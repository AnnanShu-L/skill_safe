// 聊天服务：驱动流式运行时循环并持久化。SSE 与非流式端点共用。
import type { ChatResponse, StreamEvent } from '@las/shared';
import { appendLLM, appendMessage, getLLM, getSession, usageOf } from '../context/context-manager.ts';
import { providerMode } from '../llm/provider.ts';
import { runTurnStream } from '../runtimes/base.ts';
import { getRuntime } from '../runtimes/index.ts';

export async function* chatStream(sessionId: string, text: string): AsyncGenerator<StreamEvent, ChatResponse, void> {
  const session = getSession(sessionId);
  if (!session) throw new Error('no session');
  const runtime = getRuntime(session.agent_id);

  appendMessage(sessionId, { role: 'user', content: text });
  yield { type: 'start', runtime: runtime.kind, model: providerMode().model };

  const prior = getLLM(sessionId);
  const gen = runTurnStream(runtime, prior, text);
  let r = await gen.next();
  while (!r.done) {
    // start 事件由本服务统一发出，避免重复
    if (r.value.type !== 'start') yield r.value;
    r = await gen.next();
  }
  const out = r.value;

  appendLLM(sessionId, out.newLLM);
  const ticket = out.steps.find((s) => s.ticket)?.ticket ?? null;
  appendMessage(sessionId, {
    role: 'assistant',
    content: out.reply,
    meta: { steps: out.steps, runtime: runtime.kind, model: out.model, ticket },
  });

  const usage = usageOf(getSession(sessionId)!);
  yield { type: 'usage', used: usage.used, budget: usage.budget, pct: usage.pct, compactions: usage.compactions };

  return { reply: out.reply, steps: out.steps, model: out.model, runtime: runtime.kind, ticket, usage };
}

// 非流式：把流跑完，返回最终结果
export async function chatOnce(sessionId: string, text: string): Promise<ChatResponse> {
  const gen = chatStream(sessionId, text);
  let r = await gen.next();
  while (!r.done) r = await gen.next();
  return r.value;
}
