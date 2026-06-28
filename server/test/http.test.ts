import { describe, expect, it } from 'vitest';
import { app } from '../src/http/app.ts';

async function json(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await app.request(path, init);
  return { status: res.status, body: await res.json() };
}
const post = (path: string, body: unknown) =>
  json(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('Hono HTTP 层（进程内 app.request）', () => {
  it('GET /api/architecture 返回元数据', async () => {
    const { status, body } = await json('/api/architecture');
    expect(status).toBe(200);
    expect(body.runtimes).toEqual(['claude-code', 'opencode', 'openclaw']);
    expect(Object.keys(body.tool_catalog)).toHaveLength(4);
  });

  it('GET /api/mcp/tools 经官方 SDK client 列出 4 工具', async () => {
    const { body } = await json('/api/mcp/tools');
    expect(body.tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'confirm_setpoint',
      'get_oee',
      'propose_setpoint',
      'read_tag',
    ]);
  });

  it('非流式聊天：写 842 → pending_approval + 工单', async () => {
    const { body: s } = await post('/api/sessions', { agentId: 'claude-code' });
    const { body } = await post(`/api/sessions/${s.id}/message`, { text: '把 L3 二区温度设到 842' });
    const tool = body.steps.find((x: { kind: string }) => x.kind === 'tool');
    expect(tool.status).toBe('pending_approval');
    expect(body.ticket).toBeTruthy();
  });

  it('Zod 校验：空 text → 400', async () => {
    const { body: s } = await post('/api/sessions', { agentId: 'claude-code' });
    const { status } = await post(`/api/sessions/${s.id}/message`, { text: '' });
    expect(status).toBe(400);
  });

  it('审批工单完整流程经 HTTP', async () => {
    const { body: s } = await post('/api/sessions', { agentId: 'claude-code' });
    const { body: chat } = await post(`/api/sessions/${s.id}/message`, { text: '把 L3 线速度设到 8' });
    const ticket = chat.ticket as string;
    await post(`/api/approvals/${ticket}/approve`, { approver: 'eng.a', role: 'line_engineer' });
    const { body: a2 } = await post(`/api/approvals/${ticket}/approve`, { approver: 'eng.b', role: 'process_owner' });
    expect(a2.enough).toBe(true);
    const { body: commit } = await post(`/api/approvals/${ticket}/commit`, {});
    expect(commit.status).toBe('committed');
  });
});
