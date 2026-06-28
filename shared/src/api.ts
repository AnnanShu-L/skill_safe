// ===== API 数据传输对象（DTO）=====
import type { GatewayStatus, LoopStep, RuntimeKind } from './domain.ts';

export interface SandboxProfile {
  user: string;
  readOnlyRootfs: boolean;
  capDrop: string[];
  noNewPrivileges: boolean;
  network: string;
  pidsLimit: number;
  memory: string;
  cpus: number;
  seccomp: string;
  ephemeral: boolean;
}

export interface RuntimeDTO {
  kind: RuntimeKind;
  identity: string;
  readonly: boolean;
  toolPrefix: string;
  visibleTools: string[];
  hooks: boolean;
  network: string;
  sandbox: SandboxProfile;
  sandboxAudit: { ok: boolean; issues: string[] };
  note: string;
}

export interface DisplayMessageDTO {
  id: string;
  role: 'user' | 'assistant' | 'summary';
  content: string;
  tokens: number;
  meta: {
    steps?: LoopStep[];
    runtime?: RuntimeKind;
    model?: string;
    ticket?: string | null;
    compaction?: string;
  } | null;
  ts: string;
}
export interface CompactionDTO {
  id: string;
  summarized: number;
  freed_tokens: number;
  summary: string;
  ts: string;
}
export interface UsageDTO {
  used: number;
  budget: number;
  pct: number;
  messages: number;
  compactions: number;
}
export interface SessionDTO {
  id: string;
  agent_id: RuntimeKind;
  budget: number;
  messages: DisplayMessageDTO[];
  compactions: CompactionDTO[];
  created_at: string;
}

export interface SkillMeta {
  name?: string;
  description?: string;
  tier?: string;
  'allowed-tools'?: string[] | string;
  [k: string]: unknown;
}
export interface Governance {
  tools: string[];
  ok: boolean;
  violations: string[];
}
export interface SkillDTO {
  id: string;
  meta: SkillMeta;
  body: string;
  governance: Governance;
}

export interface TicketDTO {
  ticket: string;
  line_id: string;
  tag: string;
  value: number;
  reason: string;
  agent_id: string;
  clamp: [number, number];
  status: 'pending_approval' | 'approved' | 'rejected' | 'committed' | 'verify_failed';
  approvers: { name: string; role: string; at: string }[];
  required_approvers: number;
  created_at: string;
  readback?: number;
}

export interface AuditEntryDTO {
  ts: string;
  request_id: string | null;
  agent_id: string | null;
  action: string;
  tool: string | null;
  target: { line_id?: string; tag?: string } | null;
  value: number | null;
  outcome: string | null;
  layer: string | null;
  hash: string;
  prev_hash: string;
}

// 直接调用网关的请求体（检查/测试用）
export interface ToolCallRequest {
  agent_id?: RuntimeKind;
  tool: string;
  args?: Record<string, unknown>;
  env?: string;
}

export interface ChatResponse {
  reply: string;
  steps: LoopStep[];
  model: string;
  runtime: RuntimeKind;
  ticket: string | null;
  usage: UsageDTO;
}

export type { GatewayStatus };
