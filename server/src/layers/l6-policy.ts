// ===== L6 · 策略引擎（PEP↔PDP）=====
// 内置规则引擎执行 config/policy.json（与 Rego 等价）。default allow=false。
import { policyConfigData } from '../util/config.ts';

function get(input: any, dotPath: string): unknown {
  return dotPath.split('.').reduce<any>((o, k) => (o == null ? undefined : o[k]), input);
}

function matches(when: Record<string, unknown>, input: any): boolean {
  for (const [key, expected] of Object.entries(when)) {
    if (key === 'approval.approvers_count_gte') {
      const n = ((get(input, 'approval.approvers') as unknown[]) || []).length;
      if (!(n >= (expected as number))) return false;
      continue;
    }
    if (key === 'action.value_in_clamp') {
      if (Boolean(get(input, 'action.value_in_clamp')) !== expected) return false;
      continue;
    }
    const actual = get(input, key);
    if (Array.isArray(expected)) {
      if (!expected.includes(actual)) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

export interface PolicyInput {
  subject?: Record<string, unknown>;
  action: Record<string, unknown>;
  target?: Record<string, unknown>;
  approval?: Record<string, unknown>;
  context?: Record<string, unknown>;
}
export interface PolicyDecision {
  allow: boolean;
  require_approval: boolean;
  deny_reason: string | null;
  matched: string[];
}

export function evaluate(input: PolicyInput): PolicyDecision {
  let allow = policyConfigData.default.allow;
  let requireApproval = policyConfigData.default.require_approval;
  let denyReason: string | null = null;
  const matched: string[] = [];
  for (const rule of policyConfigData.rules) {
    if (!matches(rule.when, input)) continue;
    matched.push(rule.id);
    const e = rule.effect;
    if (e.allow === true) allow = true;
    if (e.allow === false) allow = false;
    if (e.require_approval === true) requireApproval = true;
    if (e.deny_reason) denyReason = e.deny_reason;
  }
  if (denyReason) allow = false;
  return { allow, require_approval: requireApproval, deny_reason: denyReason, matched };
}

export function policyConfig() {
  return policyConfigData;
}
