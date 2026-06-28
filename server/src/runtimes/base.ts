// ===== Agent 运行时核心循环（自研 harness · 流式）=====
// 模型(stream) → tool_use → Agent 权限 → PreToolUse 钩子 → 经官方 MCP 客户端调用网关(七层) → tool_result → 回灌。
// 以 async generator 形式产出 StreamEvent，供 SSE 实时推送给前端。除模型外全部进程内自研。
import { type LoopStep, type RuntimeKind, type StreamEvent, type ToolName, llmToolDefs } from '@las/shared';
import type { StoredLLMMessage } from '../context/context-manager.ts';
import { issueToken } from '../layers/l2-identity.ts';
import { streamComplete } from '../llm/provider.ts';
import type { ContentBlock, LLMMessage, LLMResult, ToolUseBlock } from '../llm/types.ts';
import { callGatewayTool } from '../mcp/line-gateway.ts';
import type { AgentIdentity } from '../types.ts';
import type { HooksConfig } from './hooks.ts';
import { runPreToolUse } from './hooks.ts';
import type { PermissionDecision } from './permissions.ts';

export interface RuntimeSpec {
  kind: RuntimeKind;
  identity: AgentIdentity;
  systemPrompt: string;
  toolPrefix: string;
  visibleBaseTools: ToolName[];
  permission(baseTool: string, args: Record<string, any>): PermissionDecision;
  hooks?: HooksConfig;
}

export interface TurnOutput {
  reply: string;
  steps: LoopStep[];
  newLLM: StoredLLMMessage[];
  model: string;
}

const MAX_ITERS = 6;
const baseName = (name: string, prefix: string) =>
  prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;

interface ToolExec {
  steps: LoopStep[];
  events: StreamEvent[];
  result: ContentBlock;
}

async function execTool(spec: RuntimeSpec, tu: ToolUseBlock): Promise<ToolExec> {
  const base = baseName(tu.name, spec.toolPrefix);
  const steps: LoopStep[] = [];
  const events: StreamEvent[] = [];

  // Agent 侧权限
  const perm = spec.permission(base, tu.input);
  if (!perm.allow) {
    steps.push({ kind: 'blocked', tool: base, args: tu.input, reason: `Agent 侧权限拒绝：${perm.reason}` });
    events.push({ type: 'blocked', tool: base, reason: `Agent 侧权限拒绝：${perm.reason}` });
    return {
      steps,
      events,
      result: { type: 'tool_result', tool_use_id: tu.id, content: `被运行时权限拒绝：${perm.reason}`, is_error: true },
    };
  }

  // PreToolUse 钩子
  const hook = runPreToolUse(spec.hooks, { tool_name: tu.name, tool_input: tu.input });
  if (hook) {
    const reason = `PreToolUse/${hook.hook}：${hook.decision}${hook.reason ? ` — ${hook.reason}` : ''}`;
    steps.push({ kind: 'hook', tool: base, reason });
    events.push({ type: 'hook', tool: base, reason });
    if (hook.decision === 'block') {
      return {
        steps,
        events,
        result: { type: 'tool_result', tool_use_id: tu.id, content: `被钩子拦截：${hook.reason}`, is_error: true },
      };
    }
  }

  // 经官方 MCP 客户端调用网关（七层）
  const { token } = issueToken({ agentId: spec.identity.id, identity: spec.identity.identity, env: 'prod' });
  const res = await callGatewayTool(base, tu.input, { agent: spec.identity, token, requestId: tu.id });
  const gw = res.gateway;
  steps.push({
    kind: 'tool',
    tool: base,
    args: tu.input,
    status: gw?.status,
    trace: gw?.trace,
    ticket: gw?.ticket ?? null,
    request_id: gw?.request_id,
  });
  events.push({
    type: 'tool',
    tool: base,
    args: tu.input,
    status: gw?.status ?? 'rejected',
    trace: gw?.trace ?? [],
    ticket: gw?.ticket ?? null,
    request_id: gw?.request_id,
  });
  return {
    steps,
    events,
    result: { type: 'tool_result', tool_use_id: tu.id, content: res.text, is_error: res.isError },
  };
}

export async function* runTurnStream(
  spec: RuntimeSpec,
  priorLLM: StoredLLMMessage[],
  userText: string,
): AsyncGenerator<StreamEvent, TurnOutput, void> {
  const tools = llmToolDefs(spec.visibleBaseTools, spec.toolPrefix);
  const messages: LLMMessage[] = [...(priorLLM as unknown as LLMMessage[]), { role: 'user', content: userText }];
  const newLLM: StoredLLMMessage[] = [{ role: 'user', content: userText }];
  const steps: LoopStep[] = [];
  let reply = '';
  let model = '';

  for (let iter = 0; iter < MAX_ITERS; iter++) {
    const it = streamComplete({ system: spec.systemPrompt, messages, tools, maxTokens: 1024 });
    let assembled = '';
    let r = await it.next();
    while (!r.done) {
      assembled += r.value.text;
      yield { type: 'token', text: r.value.text };
      r = await it.next();
    }
    const result = r.value as LLMResult;
    model = result.model;
    messages.push({ role: 'assistant', content: result.content });
    newLLM.push({ role: 'assistant', content: result.content });

    const toolUses = result.content.filter((c): c is ToolUseBlock => c.type === 'tool_use');
    const textParts = result.content
      .filter((c) => c.type === 'text')
      .map((c: any) => c.text)
      .join('\n')
      .trim();

    if (toolUses.length === 0) {
      reply = textParts || assembled || '(无文本输出)';
      steps.push({ kind: 'final', text: reply });
      yield { type: 'final', reply, ticket: firstTicket(steps) };
      return { reply, steps, newLLM, model };
    }

    if (textParts) {
      steps.push({ kind: 'think', text: textParts });
      yield { type: 'think', text: textParts };
    }

    // 并行执行全部工具调用，按顺序回放事件以保证可读性
    const execs = await Promise.all(toolUses.map((tu) => execTool(spec, tu)));
    const toolResults: ContentBlock[] = [];
    for (const ex of execs) {
      for (const s of ex.steps) steps.push(s);
      for (const ev of ex.events) yield ev;
      toolResults.push(ex.result);
    }
    messages.push({ role: 'user', content: toolResults });
    newLLM.push({ role: 'user', content: toolResults });
  }

  reply = reply || '（已达到工具调用步数上限）';
  steps.push({ kind: 'final', text: reply });
  yield { type: 'final', reply, ticket: firstTicket(steps) };
  return { reply, steps, newLLM, model };
}

function firstTicket(steps: LoopStep[]): string | null {
  return steps.find((s) => s.ticket)?.ticket ?? null;
}
