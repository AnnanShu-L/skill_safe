// ===== MCP 中介网关 · PEP（策略执行点）=====
// 产线侧唯一入口。每次工具调用被七层逐层接住，产出可视化决策链路 trace。
import crypto from 'node:crypto';
import {
  type GatewayResult,
  type Layer,
  type ToolDef,
  type ToolName,
  type TraceStep,
  toolInputSchemas,
} from '@las/shared';
import { evaluateConduit } from './layers/l1-zoning.ts';
import { verifyApproval, verifyToken } from './layers/l2-identity.ts';
import type { TokenPayload } from './layers/l2-identity.ts';
import { governTool } from './layers/l4-tools.ts';
import { getTicket, markCommitted, stageTicket } from './layers/l5-hitl.ts';
import { clamp, limitsFor } from './layers/l6-clamp.ts';
import { evaluate } from './layers/l6-policy.ts';
import { type RecordInput, breakers, record } from './layers/l7-audit.ts';
import { getOEE, readTag, writeTag } from './tools/line-tools.ts';
import type { AgentIdentity } from './types.ts';

function step(trace: TraceStep[], layer: Layer, name: string, result: any): void {
  trace.push({ layer, name, allow: result.allow !== false, detail: result });
}
function reject(error: string, reason: string, trace: TraceStep[], requestId: string): GatewayResult {
  return { status: 'rejected', error, reason, trace, request_id: requestId };
}

export interface ToolCallInput {
  agent: AgentIdentity;
  token: string;
  tool: string;
  args: Record<string, any>;
  requestId?: string;
  srcIp?: string;
}

export function handleToolCall(call: ToolCallInput): GatewayResult {
  const trace: TraceStep[] = [];
  const requestId = call.requestId || `req-${crypto.randomBytes(3).toString('hex')}`;
  const agent = call.agent;
  const srcIp = call.srcIp || '10.10.40.7';
  const audit = (extra: RecordInput) =>
    record({
      request_id: requestId,
      agent_id: agent?.id,
      identity: agent?.identity,
      tool: call.tool,
      src_ip: srcIp,
      ...extra,
    });

  // L2 身份
  const id = verifyToken(call.token);
  step(trace, 'L2', '身份校验', { allow: id.valid, ...id });
  if (!id.valid) {
    audit({ action: 'blocked', outcome: 'blocked', layer: 'L2', decision: { reason: id.reason } });
    return reject('身份无效', id.reason as string, trace, requestId);
  }
  const subject = id.subject as TokenPayload;

  // L4 工具治理
  const gov = governTool(agent, call.tool);
  step(trace, 'L4', '工具治理', gov);
  if (!gov.allow) {
    audit({ action: 'blocked', outcome: 'blocked', layer: 'L4', decision: { reason: gov.reason } });
    return reject('工具被拒', gov.reason as string, trace, requestId);
  }
  const tool = gov.tool as ToolDef;

  // 入参 Zod 校验
  const parsed = toolInputSchemas[call.tool as ToolName].safeParse(call.args);
  step(trace, 'L4', '入参校验(Zod)', {
    allow: parsed.success,
    reason: parsed.success
      ? '入参合法'
      : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
  });
  if (!parsed.success) {
    audit({ action: 'blocked', outcome: 'rejected', layer: 'L4', decision: { reason: 'schema' } });
    return reject(
      '入参非法',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      trace,
      requestId,
    );
  }
  const args = parsed.data as Record<string, any>;

  // L1 区域 / 管道
  const egress = evaluateConduit({ from: 'agent', to: 'dmz', port: 8443 });
  step(trace, 'L1', '出站 → 网关:8443', egress);
  const south = evaluateConduit({
    from: 'dmz',
    to: tool.targetZone,
    port: tool.targetZone === 'dmz_readonly' ? 4840 : 502,
  });
  step(trace, 'L1', `南向 → ${tool.targetZone}`, south);
  if (!egress.allow || !south.allow) {
    audit({ action: 'blocked', outcome: 'blocked', layer: 'L1', decision: { reason: egress.reason || south.reason } });
    return reject('区域阻断', egress.reason || south.reason, trace, requestId);
  }

  // 只读路径
  if (tool.tier === 'read') {
    const policy = evaluate({
      subject: { agent_id: agent.id, env: subject.env },
      action: { tier: 'read', kind: tool.kind, tool: call.tool },
      target: { zone: tool.targetZone },
      context: { in_maintenance_window: true },
    });
    step(trace, 'L6', '策略评估', { ...policy });
    if (!policy.allow) {
      audit({ action: 'blocked', outcome: 'blocked', layer: 'L6', decision: policy });
      return reject('策略拒绝', '只读策略未命中', trace, requestId);
    }
    const result = call.tool === 'get_oee' ? getOEE(args.line_id) : readTag(args.line_id, args.tag);
    const a = audit({
      action: 'read',
      outcome: 'ok',
      target: { line_id: args.line_id, tag: args.tag },
      decision: policy,
    });
    step(trace, 'L7', '审计留痕', { allow: true, hash: a.hash });
    return { status: 'ok', result, trace, request_id: requestId };
  }

  // 写入路径 — L7 熔断准入
  const brk = breakers.guard(agent.id, 'write');
  step(trace, 'L7', '熔断准入', brk);
  if (!brk.allow) {
    audit({ action: 'blocked', outcome: 'blocked', layer: 'L7', decision: { reason: brk.reason } });
    return reject('熔断', brk.reason as string, trace, requestId);
  }

  if (call.tool === 'propose_setpoint') return proposeSetpoint(agent, subject, tool, args, trace, requestId, audit);
  if (call.tool === 'confirm_setpoint') return confirmSetpoint(agent, args, trace, requestId, audit);
  return reject('未实现', `工具 ${call.tool} 无处理器`, trace, requestId);
}

type AuditFn = (extra: RecordInput) => ReturnType<typeof record>;

function proposeSetpoint(
  agent: AgentIdentity,
  subject: TokenPayload,
  tool: ToolDef,
  args: Record<string, any>,
  trace: TraceStep[],
  requestId: string,
  audit: AuditFn,
): GatewayResult {
  const { line_id, tag, value, reason } = args;
  const cl = clamp({ lineId: line_id, tag, value });
  step(trace, 'L6', '服务端硬限幅', cl);
  if (!cl.allow) {
    audit({
      action: 'blocked',
      outcome: 'rejected',
      target: { line_id, tag },
      value,
      layer: 'L6',
      decision: { reason: cl.reason },
    });
    return { status: 'rejected', reason: cl.reason, trace, request_id: requestId };
  }
  const policy = evaluate({
    subject: { agent_id: agent.id, env: subject.env },
    action: { tier: 'write', kind: tool.kind, tool: 'propose_setpoint', value, value_in_clamp: true },
    target: { zone: tool.targetZone, line_id, tag, min: cl.limits?.min, max: cl.limits?.max },
    context: { in_maintenance_window: true },
  });
  step(trace, 'L6', '策略评估', { ...policy, allow: policy.allow || policy.require_approval });
  if (policy.deny_reason) {
    audit({ action: 'blocked', outcome: 'blocked', target: { line_id, tag }, value, layer: 'L6', decision: policy });
    return { status: 'rejected', reason: policy.deny_reason, trace, request_id: requestId };
  }
  if (policy.require_approval) {
    const ticket = stageTicket({
      lineId: line_id,
      tag,
      value,
      reason,
      agentId: agent.id,
      requestId,
      clamp: [cl.limits?.min as number, cl.limits?.max as number],
    });
    step(trace, 'L5', '挂起待审批', {
      allow: true,
      ticket: ticket.ticket,
      required_approvers: ticket.required_approvers,
    });
    const a = audit({
      action: 'write_request',
      outcome: 'pending_approval',
      target: { line_id, tag },
      value,
      clamp: [cl.limits?.min as number, cl.limits?.max as number],
      decision: policy,
    });
    step(trace, 'L7', '审计留痕', { allow: true, hash: a.hash });
    return {
      status: 'pending_approval',
      ticket: ticket.ticket,
      required_approvers: ticket.required_approvers,
      clamp: [cl.limits?.min as number, cl.limits?.max as number],
      trace,
      request_id: requestId,
    };
  }
  return { status: 'rejected', reason: '写入必须经审批', trace, request_id: requestId };
}

function confirmSetpoint(
  agent: AgentIdentity,
  args: Record<string, any>,
  trace: TraceStep[],
  requestId: string,
  audit: AuditFn,
): GatewayResult {
  const { ticket, approval_token } = args;
  const wr = getTicket(ticket);
  step(trace, 'L5', '取回工单', { allow: !!wr, ticket });
  if (!wr) return reject('工单不存在', ticket, trace, requestId);

  const appr = verifyApproval(approval_token, ticket);
  step(trace, 'L5', '审批令牌校验', { allow: appr.ok, ...appr });
  if (!appr.ok) {
    audit({
      action: 'blocked',
      outcome: 'blocked',
      target: { line_id: wr.line_id, tag: wr.tag },
      layer: 'L5',
      decision: { reason: appr.why },
    });
    return { status: 'rejected', reason: appr.why, trace, request_id: requestId };
  }
  const lim = limitsFor(wr.line_id, wr.tag);
  const policy = evaluate({
    subject: { agent_id: agent.id, env: 'prod' },
    action: { tier: 'write', kind: 'recipe_setpoint', value: wr.value, value_in_clamp: true },
    target: { zone: 'ot_controlled_write', line_id: wr.line_id, tag: wr.tag, min: lim?.min, max: lim?.max },
    approval: { valid: true, approvers: appr.approvers, approver_role: appr.approver_role },
    context: { in_maintenance_window: true },
  });
  step(trace, 'L6', '带审批重评估', { ...policy });
  if (!policy.allow) {
    audit({
      action: 'blocked',
      outcome: 'blocked',
      target: { line_id: wr.line_id, tag: wr.tag },
      value: wr.value,
      layer: 'L6',
      decision: policy,
    });
    return { status: 'rejected', reason: policy.deny_reason || '策略未放行', trace, request_id: requestId };
  }
  const readback = writeTag(wr.line_id, wr.tag, wr.value);
  const ok = Math.abs(readback - wr.value) <= (lim?.tol || 1);
  step(trace, 'OT', '受控写入 + 读回', { allow: ok, value: wr.value, readback, tol: lim?.tol });
  markCommitted(ticket, ok ? 'ok' : 'verify_failed', readback);
  const a = audit({
    action: 'write_commit',
    outcome: ok ? 'ok' : 'verify_failed',
    target: { line_id: wr.line_id, tag: wr.tag },
    value: wr.value,
    approver: appr.approvers,
    decision: policy,
  });
  step(trace, 'L7', '最终审计', { allow: true, hash: a.hash });
  return { status: ok ? 'committed' : 'verify_failed', readback, trace, request_id: requestId };
}
