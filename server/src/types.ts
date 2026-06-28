// 服务端内部类型（不跨端的）
import type { RuntimeKind, SandboxProfile, ToolName } from '@las/shared';

export interface AgentIdentity {
  id: string;
  kind: RuntimeKind;
  identity: string;
  readonly: boolean;
  allowTools?: ToolName[] | null;
  denyTools?: ToolName[] | null;
  sandbox: SandboxProfile;
  network?: string;
  note?: string;
  [k: string]: unknown;
}

export interface AuthContext {
  agent: AgentIdentity;
  token: string;
  requestId?: string;
}
