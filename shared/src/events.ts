// ===== SSE 流式事件（服务器 → 前端）=====
import type { GatewayStatus, LoopStep, RuntimeKind, TraceStep } from './domain.ts';

export type StreamEvent =
  | { type: 'start'; runtime: RuntimeKind; model: string }
  | { type: 'token'; text: string } // 模型流式文本增量
  | { type: 'think'; text: string } // 完整的一段思考文本
  | { type: 'hook'; tool: string; reason: string }
  | {
      type: 'tool';
      tool: string;
      args: Record<string, unknown>;
      status: GatewayStatus;
      trace: TraceStep[];
      ticket: string | null;
      request_id?: string;
    }
  | { type: 'blocked'; tool: string; reason: string }
  | { type: 'final'; reply: string; ticket: string | null }
  | { type: 'usage'; used: number; budget: number; pct: number; compactions: number }
  | { type: 'error'; message: string };

export type LoopStepKind = LoopStep['kind'];
