// ===== 上下文管理（SQLite）=====
// 展示消息 + 面向模型的 LLM 转录分开存；超预算自动压缩最早消息为摘要。
import crypto from 'node:crypto';
import type { CompactionDTO, DisplayMessageDTO, RuntimeKind, SessionDTO, UsageDTO } from '@las/shared';
import { all, get, run } from '../store/db.ts';

export interface StoredLLMMessage {
  role: 'user' | 'assistant';
  content: unknown;
}

const DEFAULT_BUDGET = 8000;

// 粗略 token 估计（Anthropic 未公开本地 tokenizer；如设 key 可改用 messages.countTokens API）。
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil([...String(text)].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1.5 : 0.28), 0));
}

interface SessionRow {
  id: string;
  agent_id: RuntimeKind;
  budget: number;
  system: string;
  created_at: string;
}
interface MessageRow {
  id: string;
  ord: number;
  role: DisplayMessageDTO['role'];
  content: string;
  tokens: number;
  meta: string | null;
  ts: string;
}

export function createSession(o: { agentId?: RuntimeKind; budget?: number; system?: string } = {}): SessionDTO {
  const id = `sess-${crypto.randomBytes(4).toString('hex')}`;
  run(
    'INSERT INTO sessions (id,agent_id,budget,system,created_at) VALUES (?,?,?,?,?)',
    id,
    o.agentId || 'claude-code',
    o.budget || DEFAULT_BUDGET,
    o.system || '',
    new Date().toISOString(),
  );
  return getSession(id) as SessionDTO;
}

function messagesOf(id: string): DisplayMessageDTO[] {
  return all<MessageRow>(
    'SELECT id,ord,role,content,tokens,meta,ts FROM messages WHERE session_id = ? ORDER BY ord',
    id,
  ).map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    tokens: r.tokens,
    meta: r.meta ? JSON.parse(r.meta) : null,
    ts: r.ts,
  }));
}
function compactionsOf(id: string): CompactionDTO[] {
  return all<CompactionDTO>(
    'SELECT id,summarized,freed_tokens,summary,ts FROM compactions WHERE session_id = ? ORDER BY ts',
    id,
  );
}

export function getSession(id: string): SessionDTO | null {
  const r = get<SessionRow>('SELECT * FROM sessions WHERE id = ?', id);
  if (!r) return null;
  return {
    id: r.id,
    agent_id: r.agent_id,
    budget: r.budget,
    messages: messagesOf(id),
    compactions: compactionsOf(id),
    created_at: r.created_at,
  };
}
export function listSessions(): SessionDTO[] {
  return all<{ id: string }>('SELECT id FROM sessions ORDER BY created_at DESC')
    .map((r) => getSession(r.id))
    .filter((s): s is SessionDTO => !!s);
}
export function clearSession(id: string): { ok: boolean } {
  for (const t of ['messages', 'llm_transcript', 'compactions']) run(`DELETE FROM ${t} WHERE session_id = ?`, id);
  run('DELETE FROM sessions WHERE id = ?', id);
  return { ok: true };
}

function systemOf(id: string): string {
  return get<{ system: string }>('SELECT system FROM sessions WHERE id = ?', id)?.system ?? '';
}
function budgetOf(id: string): number {
  return get<{ budget: number }>('SELECT budget FROM sessions WHERE id = ?', id)?.budget ?? DEFAULT_BUDGET;
}
function nextOrd(id: string): number {
  return (get<{ m: number | null }>('SELECT MAX(ord) AS m FROM messages WHERE session_id = ?', id)?.m ?? -1) + 1;
}

export function usageFromParts(
  messages: { tokens: number }[],
  system: string,
  budget: number,
  compactions: number,
): UsageDTO {
  const used = messages.reduce((n, m) => n + m.tokens, 0) + estimateTokens(system);
  return {
    used,
    budget,
    pct: Math.min(100, Math.round((used / budget) * 100)),
    messages: messages.length,
    compactions,
  };
}
export function usageOf(s: SessionDTO): UsageDTO {
  return usageFromParts(s.messages, systemOf(s.id), s.budget, s.compactions.length);
}

export function appendMessage(
  id: string,
  msg: { role: DisplayMessageDTO['role']; content: string; meta?: DisplayMessageDTO['meta'] },
): { message: DisplayMessageDTO; usage: UsageDTO } | null {
  if (!get('SELECT id FROM sessions WHERE id = ?', id)) return null;
  const m: DisplayMessageDTO = {
    id: `m-${crypto.randomBytes(3).toString('hex')}`,
    role: msg.role,
    content: msg.content,
    tokens: estimateTokens(msg.content),
    meta: msg.meta ?? null,
    ts: new Date().toISOString(),
  };
  run(
    'INSERT INTO messages (id,session_id,ord,role,content,tokens,meta,ts) VALUES (?,?,?,?,?,?,?,?)',
    m.id,
    id,
    nextOrd(id),
    m.role,
    m.content,
    m.tokens,
    m.meta ? JSON.stringify(m.meta) : null,
    m.ts,
  );
  maybeCompact(id);
  const s = getSession(id) as SessionDTO;
  return { message: m, usage: usageOf(s) };
}

export function appendLLM(id: string, msgs: StoredLLMMessage[]): void {
  let ord =
    (get<{ m: number | null }>('SELECT MAX(ord) AS m FROM llm_transcript WHERE session_id = ?', id)?.m ?? -1) + 1;
  for (const msg of msgs)
    run(
      'INSERT INTO llm_transcript (session_id,ord,role,content) VALUES (?,?,?,?)',
      id,
      ord++,
      msg.role,
      JSON.stringify(msg.content),
    );
  // 仅保留最近 16 条
  const total = get<{ n: number }>('SELECT COUNT(*) AS n FROM llm_transcript WHERE session_id = ?', id)?.n ?? 0;
  if (total > 16) {
    const cutoff = all<{ ord: number }>(
      'SELECT ord FROM llm_transcript WHERE session_id = ? ORDER BY ord DESC LIMIT 1 OFFSET 15',
      id,
    );
    if (cutoff[0]) run('DELETE FROM llm_transcript WHERE session_id = ? AND ord < ?', id, cutoff[0].ord);
  }
}
export function getLLM(id: string): StoredLLMMessage[] {
  return all<{ role: 'user' | 'assistant'; content: string }>(
    'SELECT role,content FROM llm_transcript WHERE session_id = ? ORDER BY ord',
    id,
  ).map((r) => ({ role: r.role, content: JSON.parse(r.content) }));
}

function maybeCompact(id: string): void {
  const KEEP = 6;
  const budget = budgetOf(id);
  const system = systemOf(id);
  for (let guard = 0; guard < 50; guard++) {
    const msgs = all<MessageRow>(
      'SELECT id,ord,role,content,tokens,meta FROM messages WHERE session_id = ? ORDER BY ord',
      id,
    );
    const used = msgs.reduce((n, m) => n + m.tokens, 0) + estimateTokens(system);
    if (used <= budget || msgs.length <= KEEP) return;
    const head = msgs.slice(0, msgs.length - KEEP);
    const summary = summarize(head);
    const freed = head.reduce((n, m) => n + m.tokens, 0);
    for (const m of head) run('DELETE FROM messages WHERE id = ?', m.id);
    const cmpId = `cmp-${crypto.randomBytes(3).toString('hex')}`;
    run(
      'INSERT INTO compactions (id,session_id,summarized,freed_tokens,summary,ts) VALUES (?,?,?,?,?,?)',
      cmpId,
      id,
      head.length,
      freed,
      summary,
      new Date().toISOString(),
    );
    const minOrd = get<{ m: number }>('SELECT MIN(ord) AS m FROM messages WHERE session_id = ?', id)?.m ?? 0;
    run(
      'INSERT INTO messages (id,session_id,ord,role,content,tokens,meta,ts) VALUES (?,?,?,?,?,?,?,?)',
      `m-sum-${crypto.randomBytes(2).toString('hex')}`,
      id,
      minOrd - 1,
      'summary',
      summary,
      estimateTokens(summary),
      JSON.stringify({ compaction: cmpId }),
      new Date().toISOString(),
    );
  }
}

function summarize(msgs: { role: string; content: string; meta?: string | null }[]): string {
  const asks = msgs.filter((m) => m.role === 'user').map((m) => m.content);
  const actions = msgs
    .map((m) => (m.meta ? JSON.parse(m.meta) : null))
    .flatMap((meta) =>
      (meta?.steps || []).filter((s: any) => s.kind === 'tool').map((s: any) => `${s.tool}→${s.status}`),
    );
  return `【上下文摘要】此前 ${msgs.length} 条已压缩。用户诉求：${asks.slice(0, 3).join('；') || '（无）'}${actions.length ? `。网关动作：${actions.join('，')}` : ''}。`;
}
