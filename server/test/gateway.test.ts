import { describe, expect, it } from 'vitest';
import { handleToolCall } from '../src/gateway.ts';
import { issueToken } from '../src/layers/l2-identity.ts';
import { approve, getTicket } from '../src/layers/l5-hitl.ts';
import { verifyChain } from '../src/layers/l7-audit.ts';
import { getRuntime } from '../src/runtimes/index.ts';

function call(kind: string, tool: string, args: Record<string, unknown>) {
  const rt = getRuntime(kind);
  const { token } = issueToken({ agentId: rt.identity.id, identity: rt.identity.identity });
  return handleToolCall({ agent: rt.identity, token, tool, args });
}

describe('网关 PEP 七层', () => {
  it('只读自动放行', () => {
    const r = call('claude-code', 'read_tag', { line_id: 'L3', tag: 'zone2.temp_sp' });
    expect(r.status).toBe('ok');
    expect(r.trace.every((s) => s.allow)).toBe(true);
  });

  it('范围内写 → pending_approval，链路全绿', () => {
    const r = call('claude-code', 'propose_setpoint', { line_id: 'L3', tag: 'zone2.temp_sp', value: 842, reason: 't' });
    expect(r.status).toBe('pending_approval');
    expect(r.ticket).toBeTruthy();
    expect(r.trace.every((s) => s.allow)).toBe(true);
  });

  it('越界写 → 被 L6 限幅拒', () => {
    const r = call('claude-code', 'propose_setpoint', { line_id: 'L3', tag: 'zone2.temp_sp', value: 900, reason: 't' });
    expect(r.status).toBe('rejected');
    const clampStep = r.trace.find((s) => s.name === '服务端硬限幅');
    expect(clampStep?.allow).toBe(false);
  });

  it('Zod 入参非法 → 被拒', () => {
    const r = call('claude-code', 'propose_setpoint', {
      line_id: 'L3',
      tag: 'zone2.temp_sp',
      value: 'NaN',
      reason: 't',
    });
    expect(r.status).toBe('rejected');
  });

  it('opencode 写工具 → L4 拒绝（链路止于 L4）', () => {
    const r = call('opencode', 'propose_setpoint', { line_id: 'L3', tag: 'zone2.temp_sp', value: 842, reason: 't' });
    expect(r.status).toBe('rejected');
    expect(r.trace.some((s) => s.layer === 'L4' && !s.allow)).toBe(true);
    expect(r.trace.some((s) => s.layer === 'L6')).toBe(false);
  });

  it('双人审批后 confirm → committed，审计链完整', () => {
    const p = call('claude-code', 'propose_setpoint', { line_id: 'L3', tag: 'zone2.temp_sp', value: 845, reason: 't' });
    const ticket = p.ticket as string;
    approve({ ticket, approver: 'eng.li', role: 'line_engineer' });
    const a = approve({ ticket, approver: 'eng.wang', role: 'process_owner' });
    expect(a.enough).toBe(true);
    const t = getTicket(ticket);
    const r = call('claude-code', 'confirm_setpoint', { ticket, approval_token: t?.approval_token as string });
    expect(r.status).toBe('committed');
    expect(verifyChain().ok).toBe(true);
  });
});
