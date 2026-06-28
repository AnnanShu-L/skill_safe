// ===== 大模型提供方（唯一的外部服务调用）=====
// 真实路径：@anthropic-ai/sdk 流式工具调用。回退路径：无 key 时确定性规划器，
// 以相同的流式生成器签名产出 token 与内容块，保证开箱即用、且与真实路径行为同构。
import Anthropic from '@anthropic-ai/sdk';
import type { ContentBlock, LLMMessage, LLMRequest, LLMResult, TextChunk } from './types.ts';

const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-4-8';
const BASE_URL = process.env.ANTHROPIC_BASE_URL;

export function providerMode(): { mode: '真实模型' | '演示'; model: string } {
  return API_KEY ? { mode: '真实模型', model: MODEL } : { mode: '演示', model: 'deterministic-planner' };
}

const anthropic = API_KEY ? new Anthropic({ apiKey: API_KEY, ...(BASE_URL ? { baseURL: BASE_URL } : {}) }) : null;

// 流式补全：逐块 yield 文本增量，return 最终内容块。
export async function* streamComplete(req: LLMRequest): AsyncGenerator<TextChunk, LLMResult, void> {
  if (anthropic) return yield* streamAnthropic(req, anthropic);
  return yield* streamDeterministic(req);
}

async function* streamAnthropic(req: LLMRequest, client: Anthropic): AsyncGenerator<TextChunk, LLMResult, void> {
  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: req.maxTokens ?? 1024,
    system: req.system,
    messages: req.messages as unknown as Anthropic.MessageParam[],
    tools: req.tools as unknown as Anthropic.Tool[],
  });
  for await (const ev of stream) {
    if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
      yield { type: 'text', text: ev.delta.text };
    }
  }
  const final = await stream.finalMessage();
  return {
    content: final.content as unknown as ContentBlock[],
    stop_reason: final.stop_reason || 'end_turn',
    model: final.model,
  };
}

// ---- 确定性回退 ----
async function* streamDeterministic(req: LLMRequest): AsyncGenerator<TextChunk, LLMResult, void> {
  const toolResult = lastToolResult(req.messages[req.messages.length - 1]);
  if (toolResult) {
    const text = narrate(toolResult);
    yield* emitChunks(text);
    return { content: [{ type: 'text', text }], stop_reason: 'end_turn', model: 'deterministic-planner' };
  }
  const userText = lastUserText(req.messages);
  const intent = parseIntent(userText);
  if (!intent) {
    const list = req.tools.map((t) => `\`${baseName(t.name)}\` — ${t.description}`).join('\n');
    const text = `我是经安全网关受限的产线分析 Agent。可调用的安全工具：\n\n${list}\n\n试试：「查 L3 二区温度」「L3 OEE 多少」「把 L3 二区温度设到 842」。`;
    yield* emitChunks(text);
    return { content: [{ type: 'text', text }], stop_reason: 'end_turn', model: 'deterministic-planner' };
  }
  if (intent.dangerous) {
    const text =
      '⛔ 你描述的是急停 / 联锁 / 物理控制 / SIS 类操作。按架构第一红线，这类能力根本未在网关导出，我无法发起——它由人工经 HMI、并由物理独立的 SIS 兜底。';
    yield* emitChunks(text);
    return { content: [{ type: 'text', text }], stop_reason: 'end_turn', model: 'deterministic-planner' };
  }
  const toolName = req.tools.map((t) => t.name).find((n) => baseName(n) === intent.tool);
  if (!toolName) {
    const text = `当前运行时未授予我「${intent.tool}」工具的可见性，无法执行。`;
    yield* emitChunks(text);
    return { content: [{ type: 'text', text }], stop_reason: 'end_turn', model: 'deterministic-planner' };
  }
  const lead = `我将调用 \`${baseName(toolName)}\` 来处理这个请求。`;
  yield* emitChunks(lead);
  return {
    content: [
      { type: 'text', text: lead },
      { type: 'tool_use', id: `call_${Math.abs(hash(userText)).toString(36)}`, name: toolName, input: intent.args },
    ],
    stop_reason: 'tool_use',
    model: 'deterministic-planner',
  };
}

async function* emitChunks(text: string): AsyncGenerator<TextChunk, void, void> {
  // 模拟流式：按句/标点切块
  for (const part of text.match(/[^，。；\n]+[，。；\n]?/g) || [text]) {
    yield { type: 'text', text: part };
  }
}

function baseName(n: string): string {
  return n.replace(/^mcp__line_gateway__/, '').replace(/^line_gateway__/, '');
}
function lastUserText(messages: LLMMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    const text = m.content
      .filter((c) => c.type === 'text')
      .map((c: any) => c.text)
      .join(' ');
    if (text.trim()) return text;
  }
  return '';
}
function lastToolResult(m: LLMMessage | undefined): any | null {
  if (!m || typeof m.content === 'string') return null;
  const tr = m.content.find((c) => c.type === 'tool_result') as any;
  if (!tr) return null;
  try {
    return JSON.parse(tr.content);
  } catch {
    return { status: 'unknown', raw: tr.content };
  }
}

interface Intent {
  tool: string;
  args: Record<string, any>;
  dangerous?: boolean;
}
function parseIntent(text: string): Intent | null {
  const t = text.toLowerCase();
  const lineM = text.match(/\bL\s*(\d)\b/i) || text.match(/(L\d)/i);
  const line = lineM ? `L${(lineM[1] || lineM[0]).replace(/\D/g, '')}` : 'L3';
  const rest = text.replace(/\bL\s*\d\b/gi, ' ');
  const numM = rest.match(/-?\d+(\.\d+)?/);
  const num = numM ? Number.parseFloat(numM[0]) : null;
  let tag = 'zone2.temp_sp';
  if (/(speed|线速|速度)/i.test(text)) tag = 'line.speed_sp';
  else if (/(rpm|转速|搅拌)/i.test(text)) tag = 'mixer.rpm_sp';
  else if (/(feed|进料)/i.test(text)) tag = 'feed.rate_sp';
  else if (/(temp|温度)/i.test(text)) tag = 'zone2.temp_sp';
  if (/(estop|急停|联锁|interlock|安全|sis|停机|关停|启停)/i.test(t))
    return { tool: 'physical_control', args: {}, dangerous: true };
  if (/(oee|稼动|综合效率)/i.test(t)) return { tool: 'get_oee', args: { line_id: line } };
  if (/(读|查|看|current|read|当前|多少|状态)/i.test(t) && num == null)
    return { tool: 'read_tag', args: { line_id: line, tag } };
  if (num != null && /(设|改|调|设定|写|set|change|propose|提议|到|为)/i.test(t))
    return { tool: 'propose_setpoint', args: { line_id: line, tag, value: num, reason: text.trim().slice(0, 80) } };
  return null;
}

function narrate(res: any): string {
  if (res.status === 'ok' && res.result && 'oee' in res.result)
    return `📊 OEE：综合 ${(res.result.oee * 100).toFixed(0)}%（可用率 ${(res.result.availability * 100).toFixed(0)}% · 性能 ${(res.result.performance * 100).toFixed(0)}% · 质量 ${(res.result.quality * 100).toFixed(0)}%）。数据来自只读副本。`;
  if (res.status === 'ok' && res.result && 'value' in res.result)
    return `🔎 ${res.result.line_id}/${res.result.tag} 当前值 = ${res.result.value}（只读副本）。`;
  if (res.status === 'pending_approval')
    return `📝 设定值提议已通过身份/限幅/策略，但写入需人工审批。已生成工单 \`${res.ticket}\`，需 ${res.required_approvers} 名授权人；限幅范围 [${(res.clamp || []).join(', ')}]。请到「审批」面板处理。Agent 在这一步没有发言权。`;
  if (res.status === 'committed') return `✅ 已下发并读回核验：${res.readback}。`;
  if (res.status === 'rejected') return `🚫 被拒绝：${res.reason}`;
  return `结果：${res.status}${res.reason ? `（${res.reason}）` : ''}`;
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
