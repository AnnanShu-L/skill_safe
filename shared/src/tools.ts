// ===== 网关安全工具：Zod 入参 schema（单一真源）=====
// 同一份 Zod 既用于 (1) MCP registerTool 的 inputSchema（raw shape），
// (2) Anthropic 工具定义的 input_schema（JSON Schema），(3) 网关入参运行时校验。
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { Tier, ToolName } from './domain.ts';

// MCP registerTool 需要的是 raw shape（字段→ZodType 的对象）
export const toolInputShapes = {
  get_oee: { line_id: z.string().describe('产线 ID，如 L3') },
  read_tag: { line_id: z.string(), tag: z.string().describe('标签名，如 zone2.temp_sp') },
  propose_setpoint: {
    line_id: z.string(),
    tag: z.string(),
    value: z.number().describe('目标设定值'),
    reason: z.string().describe('变更理由'),
  },
  confirm_setpoint: {
    ticket: z.string().describe('待审批工单号'),
    approval_token: z.string().describe('人工签发的审批令牌'),
  },
} as const;

export const toolInputSchemas = {
  get_oee: z.object(toolInputShapes.get_oee),
  read_tag: z.object(toolInputShapes.read_tag),
  propose_setpoint: z.object(toolInputShapes.propose_setpoint),
  confirm_setpoint: z.object(toolInputShapes.confirm_setpoint),
} satisfies Record<ToolName, z.ZodTypeAny>;

export interface ToolDef {
  tier: Tier;
  kind: string;
  targetZone: string;
  desc: string;
}

export const TOOL_CATALOG: Record<ToolName, ToolDef> = {
  get_oee: { tier: 'read', kind: 'get_oee', targetZone: 'dmz_readonly', desc: '只读：从历史只读副本取 OEE。' },
  read_tag: {
    tier: 'read',
    kind: 'read_tag',
    targetZone: 'dmz_readonly',
    desc: '只读：读取某标签当前值（只读副本，不触实时控制网）。',
  },
  propose_setpoint: {
    tier: 'write',
    kind: 'recipe_setpoint',
    targetZone: 'ot_controlled_write',
    desc: '写入第一步：提议设定值，永不立即生效，返回待人工授权工单。',
  },
  confirm_setpoint: {
    tier: 'write',
    kind: 'recipe_setpoint',
    targetZone: 'ot_controlled_write',
    desc: '写入第二步：携带审批令牌确认下发，写入后读回核验。',
  },
};

// 架构红线：根本未导出的能力（不是被拒绝，是接口里不存在）
export const NEVER_EXPOSED = ['raw_shell', 'estop', 'disable_interlock', 'physical_control', 'write_sis'];

export const TOOL_NAMES = Object.keys(TOOL_CATALOG) as ToolName[];

// 生成 JSON Schema（喂 Anthropic 工具定义）
export function toolJsonSchema(name: ToolName): Record<string, unknown> {
  return zodToJsonSchema(toolInputSchemas[name], { target: 'jsonSchema7' }) as Record<string, unknown>;
}

export interface LLMToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

// 给定可见工具名 + 前缀，产出 Anthropic 工具定义数组
export function llmToolDefs(visible: ToolName[], prefix = ''): LLMToolDef[] {
  return visible.map((n) => ({
    name: prefix + n,
    description: TOOL_CATALOG[n].desc,
    input_schema: toolJsonSchema(n),
  }));
}
