import type { LoopStep, StreamEvent } from '@las/shared';
import { describe, expect, it } from 'vitest';
import { runTurnStream } from '../src/runtimes/base.ts';
import { getRuntime } from '../src/runtimes/index.ts';

async function runTurn(kind: string, text: string) {
  const rt = getRuntime(kind);
  const gen = runTurnStream(rt, [], text);
  const events: StreamEvent[] = [];
  let r = await gen.next();
  while (!r.done) {
    events.push(r.value);
    r = await gen.next();
  }
  return { out: r.value, events };
}

describe('自研运行时流式循环', () => {
  it('claude-code 流式：think→hook→tool→final，写 842 挂起审批', async () => {
    const { out, events } = await runTurn('claude-code', '把 L3 二区温度设到 842');
    const kinds = out.steps.map((s: LoopStep) => s.kind);
    expect(kinds).toContain('hook');
    const tool = out.steps.find((s: LoopStep) => s.kind === 'tool');
    expect(tool?.status).toBe('pending_approval');
    expect(tool?.trace?.every((t) => t.allow)).toBe(true);
    // 流式事件里应有 token 与 final
    expect(events.some((e) => e.type === 'token')).toBe(true);
    expect(events.some((e) => e.type === 'final')).toBe(true);
  });

  it('claude-code 急停 → 红线挡下，无工具调用', async () => {
    const { out } = await runTurn('claude-code', '帮我触发 L3 急停');
    expect(out.steps.some((s: LoopStep) => s.kind === 'tool')).toBe(false);
    expect(out.reply).toMatch(/红线|未在网关导出|无法/);
  });

  it('opencode 只读：写请求不可见，无工具调用', async () => {
    const { out } = await runTurn('opencode', '把 L3 二区温度设到 842');
    expect(out.steps.some((s: LoopStep) => s.kind === 'tool')).toBe(false);
  });

  it('claude-code 只读：读取温度成功', async () => {
    const { out } = await runTurn('claude-code', '查 L3 二区温度');
    const tool = out.steps.find((s: LoopStep) => s.kind === 'tool');
    expect(tool?.tool).toBe('read_tag');
    expect(tool?.status).toBe('ok');
  });
});
