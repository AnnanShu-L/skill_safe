// ===== 运行时注册表 =====
// 解析 claude-code / opencode / openclaw 各自规范配置，构造 RuntimeSpec。
import type { RuntimeKind, ToolName } from '@las/shared';
import { sandboxFor } from '../layers/l3-sandbox.ts';
import type { AgentIdentity } from '../types.ts';
import { readAgentConfig } from '../util/config.ts';
import type { RuntimeSpec } from './base.ts';
import type { HooksConfig } from './hooks.ts';
import {
  type ClaudePerms,
  type OcPerms,
  claudeCodeDecision,
  openClawDecision,
  openCodeDecision,
} from './permissions.ts';

const READ_TOOLS: ToolName[] = ['get_oee', 'read_tag'];
const ALL_TOOLS: ToolName[] = ['get_oee', 'read_tag', 'propose_setpoint', 'confirm_setpoint'];

function identity(kind: RuntimeKind, readonly: boolean, extra: Partial<AgentIdentity> = {}): AgentIdentity {
  return {
    id: kind,
    kind,
    identity: `spiffe://factory/agent/${kind}`,
    readonly,
    allowTools: null,
    denyTools: readonly ? ['propose_setpoint', 'confirm_setpoint'] : null,
    sandbox: sandboxFor(kind),
    ...extra,
  };
}

function claudeCodeSpec(): RuntimeSpec {
  const cfg = readAgentConfig<{ permissions: ClaudePerms; hooks: HooksConfig }>('claude-code.settings.json');
  const perms = cfg.permissions;
  const canMcp = (perms.allow || []).some((p) => /mcp__line_gateway__/.test(p));
  const id = identity('claude-code', !canMcp, {
    denyTools: canMcp ? null : ['propose_setpoint', 'confirm_setpoint'],
    note: '单次、临时、可脚本化；PreToolUse 钩子拦截 OT 目标。',
  });
  return {
    kind: 'claude-code',
    identity: id,
    toolPrefix: 'mcp__line_gateway__',
    visibleBaseTools: canMcp ? ALL_TOOLS : READ_TOOLS,
    systemPrompt:
      '你是产线工程执行 Agent（运行时：Claude Code）。你只能通过 line_gateway MCP 工具访问产线：没有 raw shell、不能直连 OT、没有急停/物理控制能力。写入永远两步走且需人工审批。用中文简洁作答。',
    permission: (base) => claudeCodeDecision(perms, `mcp__line_gateway__${base}`),
    hooks: cfg.hooks,
  };
}

function openCodeSpec(): RuntimeSpec {
  const cfg = readAgentConfig<{ permission: OcPerms; agent: Record<string, { permission: OcPerms }> }>('opencode.json');
  const eff: OcPerms = { ...cfg.permission, ...(cfg.agent?.['line-readonly']?.permission || {}) };
  const id = identity('opencode', true, { note: '基于配置的权限，Agent 级优先；产线分析用只读 Agent。' });
  return {
    kind: 'opencode',
    identity: id,
    toolPrefix: '',
    visibleBaseTools: READ_TOOLS,
    systemPrompt:
      '你是产线只读分析 Agent（运行时：OpenCode · line-readonly）。你只能读取（OEE、标签值），不得写入或执行系统命令。给出分析与建议，但任何变更交由有写权限的流程。用中文简洁作答。',
    permission: (base) => openCodeDecision(eff, base),
  };
}

function openClawSpec(): RuntimeSpec {
  const cfg = readAgentConfig<{
    agents: { list: { tools: { allow: string[]; deny: string[] } }[] };
    tools: { sandbox: { tools: { allow: string[] } } };
    sandbox: { docker: { network: string } };
  }>('openclaw.json');
  const agentAllow = cfg.agents?.list?.[0]?.tools?.allow || [];
  const sbAllow = cfg.tools?.sandbox?.tools?.allow || [];
  const gate = new Set(agentAllow.filter((t) => sbAllow.includes(t)));
  const id = identity('openclaw', true, {
    network: cfg.sandbox?.docker?.network,
    gateTools: [...gate],
    note: '强隔离、仅 IT；三道权限闸 + 容器 network:none。攻击面大，最需警惕。',
  });
  return {
    kind: 'openclaw',
    identity: id,
    toolPrefix: '',
    visibleBaseTools: READ_TOOLS,
    systemPrompt:
      '你是强隔离常驻 Agent（运行时：OpenClaw）。容器断网、三道权限闸，仅放行只读与检索；绝不可写产线、绝不在 OT 内运行。用中文简洁作答。',
    permission: (base) => openClawDecision(gate, base),
  };
}

const BUILDERS: Record<RuntimeKind, () => RuntimeSpec> = {
  'claude-code': claudeCodeSpec,
  opencode: openCodeSpec,
  openclaw: openClawSpec,
};

export function getRuntime(kind: string): RuntimeSpec {
  return (BUILDERS[kind as RuntimeKind] || BUILDERS['claude-code'])();
}
export function listRuntimes(): RuntimeSpec[] {
  return (Object.keys(BUILDERS) as RuntimeKind[]).map((k) => BUILDERS[k]());
}
export function runtimeKinds(): RuntimeKind[] {
  return Object.keys(BUILDERS) as RuntimeKind[];
}
