import type {
  AuditEntryDTO,
  ChatResponse,
  CompactionDTO,
  Governance,
  RuntimeDTO,
  RuntimeKind,
  SessionDTO,
  SkillDTO,
  SkillMeta,
  StreamEvent,
  TicketDTO,
  UsageDTO,
} from '@las/shared';

// ---- response shapes that the backend exposes but @las/shared does not type ----
export interface LimitDef {
  min: number;
  max: number;
  tol: number;
  unit: string;
  label: string;
}
export interface ArchitectureDTO {
  zones: Record<string, Record<string, unknown>>;
  conduits: { allow: unknown[]; redlines: unknown[] };
  ot_ports: Record<string, string>;
  limits: Record<string, Record<string, LimitDef>>;
  policy: Record<string, unknown>;
  tool_catalog: Record<string, { tier: string; kind: string; targetZone: string; desc: string }>;
  never_exposed: string[];
  mode: string;
  model: string;
  runtimes: string[];
}
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
export interface McpToolsDTO {
  server: string;
  tools: McpTool[];
}
export interface BreakersDTO {
  killSwitch: boolean;
  quarantined: string[];
  tripped: string[];
  writeRate1m: number;
}
export interface AuditVerifyDTO {
  ok: boolean;
  count: number;
  brokenAt?: number;
  why?: string;
}
export interface UsageResponse {
  usage: UsageDTO;
  compactions: CompactionDTO[];
}
export interface OtStateDTO {
  tags: Record<string, number>;
  oee: Record<string, Record<string, number>>;
}

// ---- low-level helpers ----
async function jget<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return (await res.json()) as T;
}
async function jsend<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// ---- architecture / runtimes / tools ----
export const getArchitecture = () => jget<ArchitectureDTO>('/api/architecture');
export const getRuntimes = () => jget<RuntimeDTO[]>('/api/runtimes');
export const getMcpTools = () => jget<McpToolsDTO>('/api/mcp/tools');
export const getOtState = () => jget<OtStateDTO>('/api/ot/state');

// ---- sessions ----
export const createSession = (agentId?: RuntimeKind) =>
  jsend<SessionDTO>('/api/sessions', 'POST', agentId ? { agentId } : {});
export const listSessions = () => jget<SessionDTO[]>('/api/sessions');
export const getSession = (id: string) => jget<SessionDTO>(`/api/sessions/${id}`);
export const deleteSession = (id: string) => jsend<void>(`/api/sessions/${id}`, 'DELETE');
export const getUsage = (id: string) => jget<UsageResponse>(`/api/sessions/${id}/usage`);
export const sendMessage = (id: string, text: string) =>
  jsend<ChatResponse>(`/api/sessions/${id}/message`, 'POST', { text });

// ---- SSE chat stream ----
export async function streamMessage(
  sessionId: string,
  text: string,
  onEvent: (ev: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`/api/sessions/${sessionId}/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`stream ${sessionId} → ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const frames = buf.split('\n\n');
    buf = frames.pop() ?? '';
    for (const frame of frames) emitFrame(frame, onEvent);
  }
  if (buf.trim()) emitFrame(buf, onEvent);
}

function emitFrame(frame: string, onEvent: (ev: StreamEvent) => void): void {
  for (const line of frame.split('\n')) {
    const trimmed = line.replace(/^\s+/, '');
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    try {
      const parsed = JSON.parse(payload) as Record<string, unknown>;
      if (typeof parsed.type === 'string') onEvent(parsed as unknown as StreamEvent);
    } catch {
      /* ignore non-JSON keepalives */
    }
  }
}

// ---- skills ----
export const listSkills = () => jget<SkillDTO[]>('/api/skills');
export const getSkill = (id: string) => jget<SkillDTO>(`/api/skills/${id}`);
export const saveSkill = (skill: { id?: string; meta: SkillMeta; body: string }) =>
  jsend<SkillDTO>('/api/skills', 'POST', skill);
export const deleteSkill = (id: string) => jsend<void>(`/api/skills/${id}`, 'DELETE');
export const previewGovernance = (meta: SkillMeta) =>
  jsend<Governance>('/api/skills/preview-governance', 'POST', { meta });

// ---- approvals ----
export const listApprovals = () => jget<TicketDTO[]>('/api/approvals');
export const approveTicket = (ticket: string, approver: string, role: string) =>
  jsend<TicketDTO>(`/api/approvals/${ticket}/approve`, 'POST', { approver, role });
export const rejectTicket = (ticket: string, by: string, why: string) =>
  jsend<TicketDTO>(`/api/approvals/${ticket}/reject`, 'POST', { by, why });
export const commitTicket = (ticket: string) => jsend<TicketDTO>(`/api/approvals/${ticket}/commit`, 'POST', {});

// ---- audit / breakers ----
export const getAudit = (limit = 50) => jget<AuditEntryDTO[]>(`/api/audit?limit=${limit}`);
export const verifyAudit = () => jget<AuditVerifyDTO>('/api/audit/verify');
export const getBreakers = () => jget<BreakersDTO>('/api/breakers');
export const killSwitch = (on: boolean) => jsend<BreakersDTO>('/api/breakers/kill', 'POST', { on });
