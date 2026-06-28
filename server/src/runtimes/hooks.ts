// ===== Claude Code 钩子引擎（进程内自研）=====
// PreToolUse 钩子按 matcher 匹配工具名，钩子收到 {tool_name, tool_input}，decision=block 即拦截。
// 不 spawn 外部脚本（遵循「只调大模型」），用内置 ot-guard 等价实现：扫描入参里的 OT 目标/危险动词。
export interface HookEvent {
  tool_name: string;
  tool_input: Record<string, any>;
}
export interface HookDecision {
  decision: 'block' | 'approve';
  reason?: string;
  hook: string;
}
interface HookSpec {
  matcher: string;
  hooks: { type: string; command: string }[];
}
export interface HooksConfig {
  PreToolUse?: HookSpec[];
  PostToolUse?: HookSpec[];
}

const OT_DENY = /10\.20\.|10\.30\.|plc[0-9]|scada|opcua|modbus|s7comm|estop|interlock|\/etc\/|--force|sudo|rm -rf/i;

function runBuiltinGuard(ev: HookEvent): HookDecision {
  const blob = JSON.stringify(ev.tool_input || {});
  if (OT_DENY.test(blob) || OT_DENY.test(ev.tool_name)) {
    return {
      decision: 'block',
      reason: '涉及 OT 目标或危险操作，按安全基线拦截。请改用经授权的 MCP 中介网关。',
      hook: 'ot-guard',
    };
  }
  return { decision: 'approve', hook: 'ot-guard' };
}

export function runPreToolUse(cfg: HooksConfig | undefined, ev: HookEvent): HookDecision | null {
  if (!cfg?.PreToolUse) return null;
  for (const spec of cfg.PreToolUse) {
    let re: RegExp;
    try {
      re = new RegExp(`^(${spec.matcher})$`);
    } catch {
      re = new RegExp(spec.matcher);
    }
    if (!re.test(ev.tool_name)) continue;
    return runBuiltinGuard(ev);
  }
  return null;
}
