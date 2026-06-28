// ===== 运行时权限匹配（各遵循其规范）=====
// Agent 侧 L4（纵深防御第一道）；网关服务端会再校验一次。
export interface PermissionDecision {
  allow: boolean;
  ask?: boolean;
  reason: string;
  rule?: string;
}

// ---- Claude Code：allow/deny glob 规则 ----
function globToRe(glob: string): RegExp {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, ' ')
    .replace(/\*/g, '[^)]*')
    .replace(/ /g, '.*');
  return new RegExp(`^${re}$`);
}
export interface ClaudePerms {
  defaultMode?: string;
  allow?: string[];
  deny?: string[];
  ask?: string[];
}
export function claudeCodeDecision(perms: ClaudePerms, permString: string): PermissionDecision {
  for (const rule of perms.deny || [])
    if (globToRe(rule).test(permString)) return { allow: false, reason: `命中 deny 规则 ${rule}`, rule };
  for (const rule of perms.allow || [])
    if (globToRe(rule).test(permString)) return { allow: true, reason: `命中 allow 规则 ${rule}`, rule };
  for (const rule of perms.ask || [])
    if (globToRe(rule).test(permString))
      return { allow: true, ask: true, reason: `命中 ask 规则 ${rule}（需确认）`, rule };
  const mode = perms.defaultMode || 'default';
  if (mode === 'bypassPermissions' || mode === 'acceptEdits') return { allow: true, reason: `defaultMode=${mode}` };
  return { allow: false, ask: true, reason: `未匹配规则，defaultMode=${mode} → 默认不放行` };
}

// ---- OpenCode：按工具类别 allow/ask/deny ----
export type OcPerm = 'allow' | 'ask' | 'deny';
export interface OcPerms {
  [category: string]: OcPerm;
}
export function ocCategoryOf(baseTool: string): string {
  return baseTool === 'get_oee' || baseTool === 'read_tag' ? 'read' : 'edit';
}
export function openCodeDecision(perms: OcPerms, baseTool: string): PermissionDecision {
  const cat = ocCategoryOf(baseTool);
  const p = perms[cat] ?? perms['*'] ?? 'deny';
  if (p === 'allow') return { allow: true, reason: `OpenCode permission.${cat}=allow`, rule: cat };
  if (p === 'ask') return { allow: true, ask: true, reason: `OpenCode permission.${cat}=ask（需确认）`, rule: cat };
  return { allow: false, reason: `OpenCode permission.${cat}=deny`, rule: cat };
}

// ---- OpenClaw：三道闸取交集，按能力放行 ----
export function openClawDecision(allowedGate: Set<string>, baseTool: string): PermissionDecision {
  const needsWrite = baseTool === 'propose_setpoint' || baseTool === 'confirm_setpoint';
  const cap = needsWrite ? 'write' : 'read';
  if (allowedGate.has(cap)) return { allow: true, reason: `OpenClaw 三道闸放行能力 '${cap}'`, rule: cap };
  return { allow: false, reason: `OpenClaw 三道闸未放行能力 '${cap}'（agent.tools ∩ sandbox.tools 不含）`, rule: cap };
}
