// ===== Hono 应用：全部 API + SSE =====
import { zValidator } from '@hono/zod-validator';
import { NEVER_EXPOSED, TOOL_CATALOG } from '@las/shared';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import * as ctx from '../context/context-manager.ts';
import { handleToolCall } from '../gateway.ts';
import { zonesConfig } from '../layers/l1-zoning.ts';
import { issueToken } from '../layers/l2-identity.ts';
import { auditSandbox } from '../layers/l3-sandbox.ts';
import * as hitl from '../layers/l5-hitl.ts';
import { allLimits } from '../layers/l6-clamp.ts';
import { policyConfig } from '../layers/l6-policy.ts';
import { breakers, recentAudit, releaseQuarantine, setKillSwitch, verifyChain } from '../layers/l7-audit.ts';
import { providerMode } from '../llm/provider.ts';
import { listGatewayTools } from '../mcp/line-gateway.ts';
import { getRuntime, listRuntimes, runtimeKinds } from '../runtimes/index.ts';
import { chatOnce, chatStream } from '../service/chat.ts';
import * as skills from '../skills/skill-manager.ts';
import { snapshot } from '../tools/line-tools.ts';

export const app = new Hono();

// ---- 架构 / 元数据 ----
app.get('/api/architecture', (c) =>
  c.json({
    zones: zonesConfig.zones,
    conduits: zonesConfig.conduits,
    ot_ports: zonesConfig.ot_ports,
    limits: allLimits(),
    policy: policyConfig(),
    tool_catalog: TOOL_CATALOG,
    never_exposed: NEVER_EXPOSED,
    ...providerMode(),
    runtimes: runtimeKinds(),
  }),
);

// ---- 运行时 ----
app.get('/api/runtimes', (c) =>
  c.json(
    listRuntimes().map((r) => ({
      kind: r.kind,
      identity: r.identity.identity,
      readonly: r.identity.readonly,
      toolPrefix: r.toolPrefix,
      visibleTools: r.visibleBaseTools,
      hooks: !!r.hooks,
      sandbox: r.identity.sandbox,
      sandboxAudit: auditSandbox(r.identity.sandbox),
      network: (r.identity.network as string) ?? r.identity.sandbox.network,
      note: r.identity.note ?? '',
    })),
  ),
);

// ---- MCP 自省 ----
app.get('/api/mcp/tools', async (c) => c.json({ server: 'line_gateway', tools: await listGatewayTools() }));

// ---- 会话 / 上下文 ----
app.post(
  '/api/sessions',
  zValidator(
    'json',
    z
      .object({ agentId: z.enum(['claude-code', 'opencode', 'openclaw']).optional(), budget: z.number().optional() })
      .optional(),
  ),
  (c) => {
    const body = (c.req.valid('json') as { agentId?: any; budget?: number }) || {};
    return c.json(ctx.createSession(body));
  },
);
app.get('/api/sessions', (c) => c.json(ctx.listSessions()));
app.get('/api/sessions/:id', (c) => {
  const s = ctx.getSession(c.req.param('id'));
  return s ? c.json(s) : c.json({ error: 'not found' }, 404);
});
app.delete('/api/sessions/:id', (c) => c.json(ctx.clearSession(c.req.param('id'))));
app.get('/api/sessions/:id/usage', (c) => {
  const s = ctx.getSession(c.req.param('id'));
  return s ? c.json({ usage: ctx.usageOf(s), compactions: s.compactions }) : c.json({ error: 'not found' }, 404);
});

const msgSchema = z.object({ text: z.string().min(1) });
app.post('/api/sessions/:id/message', zValidator('json', msgSchema), async (c) => {
  const id = c.req.param('id');
  if (!ctx.getSession(id)) return c.json({ error: 'no session' }, 404);
  return c.json(await chatOnce(id, c.req.valid('json').text));
});

// SSE 流式聊天
app.post('/api/sessions/:id/stream', zValidator('json', msgSchema), (c) => {
  const id = c.req.param('id');
  if (!ctx.getSession(id)) return c.json({ error: 'no session' }, 404);
  const text = c.req.valid('json').text;
  return streamSSE(c, async (stream) => {
    try {
      const gen = chatStream(id, text);
      let r = await gen.next();
      while (!r.done) {
        await stream.writeSSE({ data: JSON.stringify(r.value) });
        r = await gen.next();
      }
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ ok: true }) });
    } catch (e) {
      await stream.writeSSE({ data: JSON.stringify({ type: 'error', message: String((e as Error)?.message || e) }) });
    }
  });
});

// ---- 技能 ----
app.get('/api/skills', async (c) => c.json(await skills.listSkills()));
app.get('/api/skills/:id', async (c) => {
  const s = await skills.getSkill(c.req.param('id'));
  return s ? c.json(s) : c.json({ error: 'not found' }, 404);
});
app.post('/api/skills', async (c) => c.json(await skills.saveSkill(await c.req.json())));
app.delete('/api/skills/:id', async (c) => c.json(await skills.deleteSkill(c.req.param('id'))));
app.post('/api/skills/preview-governance', async (c) => {
  const body = await c.req.json();
  return c.json(skills.governSkill(body.meta || {}));
});

// ---- 审批 (HITL) ----
app.get('/api/approvals', (c) => c.json(hitl.listTickets()));
app.post('/api/approvals/:ticket/approve', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json(
    hitl.approve({
      ticket: c.req.param('ticket'),
      approver: b.approver || 'eng.unknown',
      role: b.role || 'line_engineer',
    }),
  );
});
app.post('/api/approvals/:ticket/reject', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json(hitl.reject({ ticket: c.req.param('ticket'), by: b.by || 'eng.unknown', why: b.why || '人工驳回' }));
});
app.post('/api/approvals/:ticket/commit', (c) => {
  const ticket = c.req.param('ticket');
  const t = hitl.getTicket(ticket);
  if (!t) return c.json({ error: '工单不存在' }, 404);
  if (t.status !== 'approved') return c.json({ error: `工单状态 ${t.status}，尚未满足审批` }, 400);
  const runtime = getRuntime(t.agent_id);
  const { token } = issueToken({ agentId: runtime.identity.id, identity: runtime.identity.identity, env: 'prod' });
  return c.json(
    handleToolCall({
      agent: runtime.identity,
      token,
      tool: 'confirm_setpoint',
      args: { ticket, approval_token: t.approval_token },
    }),
  );
});

// ---- 审计 / 熔断 ----
app.get('/api/audit', (c) => c.json(recentAudit(Number(c.req.query('limit')) || 100)));
app.get('/api/audit/verify', (c) => c.json(verifyChain()));
app.get('/api/breakers', (c) => c.json(breakers.status()));
app.post('/api/breakers/kill', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  setKillSwitch(!!b.on);
  return c.json(breakers.status());
});
app.post('/api/breakers/release', async (c) => {
  const b = await c.req.json().catch(() => ({}));
  releaseQuarantine(b.agent);
  return c.json(breakers.status());
});

// ---- 直接调用网关（检查/测试）----
app.post('/api/tools/call', async (c) => {
  const b = await c.req.json();
  const runtime = getRuntime(b.agent_id || 'claude-code');
  const { token } = issueToken({
    agentId: runtime.identity.id,
    identity: runtime.identity.identity,
    env: b.env || 'prod',
  });
  return c.json(handleToolCall({ agent: runtime.identity, token, tool: b.tool, args: b.args || {} }));
});

// ---- OT 现场状态 ----
app.get('/api/ot/state', (c) => c.json(snapshot()));
