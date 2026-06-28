// ===== L4 · 工具与能力治理（服务端）=====
// 网关只导出少数有类型的安全工具；急停/物理控制根本未导出。按 Agent 裁剪白名单。
import { NEVER_EXPOSED, TOOL_CATALOG, type ToolDef, type ToolName } from '@las/shared';
import type { AgentIdentity } from '../types.ts';

export function toolsForAgent(agent: AgentIdentity): ToolName[] {
  const all = Object.keys(TOOL_CATALOG) as ToolName[];
  if (agent.readonly) return all.filter((t) => TOOL_CATALOG[t].tier === 'read');
  let visible = all;
  if (agent.allowTools) visible = visible.filter((t) => agent.allowTools?.includes(t));
  if (agent.denyTools) visible = visible.filter((t) => !agent.denyTools?.includes(t));
  return visible;
}

export function governTool(
  agent: AgentIdentity,
  toolName: string,
): { allow: boolean; reason?: string; tool?: ToolDef } {
  if (NEVER_EXPOSED.includes(toolName))
    return { allow: false, reason: `工具 '${toolName}' 根本未在网关导出（架构红线）` };
  const tool = (TOOL_CATALOG as Record<string, ToolDef>)[toolName];
  if (!tool) return { allow: false, reason: `未知工具 '${toolName}'` };
  if (!toolsForAgent(agent).includes(toolName as ToolName)) {
    return { allow: false, reason: `Agent '${agent.id}' 工具白名单不含 '${toolName}'（默认拒绝）` };
  }
  return { allow: true, tool };
}

export { TOOL_CATALOG, NEVER_EXPOSED };
