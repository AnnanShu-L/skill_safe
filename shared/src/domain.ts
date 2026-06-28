// ===== 跨端共享的领域类型 =====
export type RuntimeKind = 'claude-code' | 'opencode' | 'openclaw';
export type Tier = 'read' | 'write' | 'physical_control' | 'safety';
export type Layer = 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6' | 'L7' | 'OT' | 'RT';
export type ToolName = 'get_oee' | 'read_tag' | 'propose_setpoint' | 'confirm_setpoint';

export type GatewayStatus = 'ok' | 'pending_approval' | 'committed' | 'verify_failed' | 'rejected';

// 七层决策链路的一步
export interface TraceStep {
  layer: Layer;
  name: string;
  allow: boolean;
  detail?: Record<string, unknown>;
}

// 网关返回（面向展示的精简形态）
export interface GatewayResult {
  status: GatewayStatus;
  result?: unknown;
  reason?: string;
  error?: string;
  ticket?: string | null;
  required_approvers?: number;
  clamp?: [number, number];
  readback?: number;
  trace: TraceStep[];
  request_id: string;
}

// Agent 运行时循环的一步（推给前端可视化）
export interface LoopStep {
  kind: 'think' | 'tool' | 'final' | 'blocked' | 'hook' | 'token';
  text?: string;
  tool?: string;
  args?: Record<string, unknown>;
  status?: GatewayStatus;
  reason?: string;
  trace?: TraceStep[];
  ticket?: string | null;
  request_id?: string;
}

export const LAYER_NAME: Record<Layer, string> = {
  L1: '区域/管道',
  L2: '身份',
  L3: '沙箱',
  L4: '工具治理',
  L5: '人在回路',
  L6: '策略/护栏',
  L7: '审计/熔断',
  OT: '受控写入',
  RT: '运行时',
};

export const RUNTIME_LABEL: Record<RuntimeKind, string> = {
  'claude-code': 'Claude Code',
  opencode: 'OpenCode',
  openclaw: 'OpenClaw',
};
