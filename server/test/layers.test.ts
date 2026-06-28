import { describe, expect, it } from 'vitest';
import { evaluateConduit } from '../src/layers/l1-zoning.ts';
import { clamp } from '../src/layers/l6-clamp.ts';
import { evaluate } from '../src/layers/l6-policy.ts';
import { claudeCodeDecision, openClawDecision, openCodeDecision } from '../src/runtimes/permissions.ts';

describe('L1 区域/管道', () => {
  it('Agent→OT 命中红线被拒', () => {
    const r = evaluateConduit({ from: 'agent', to: 'ot_control' });
    expect(r.allow).toBe(false);
    expect(r.redline).toBe('agent-to-ot');
  });
  it('任何→SIS 被拒', () => {
    expect(evaluateConduit({ from: 'dmz', to: 'sis' }).allow).toBe(false);
  });
  it('Agent→网关:8443 放行', () => {
    expect(evaluateConduit({ from: 'agent', to: 'dmz', port: 8443 }).allow).toBe(true);
  });
});

describe('L6 硬限幅', () => {
  it('范围内放行', () => {
    expect(clamp({ lineId: 'L3', tag: 'zone2.temp_sp', value: 842 }).allow).toBe(true);
  });
  it('越界拒绝', () => {
    const r = clamp({ lineId: 'L3', tag: 'zone2.temp_sp', value: 900 });
    expect(r.allow).toBe(false);
    expect(r.reason).toMatch(/超出安全范围/);
  });
  it('无配置=未授权', () => {
    expect(clamp({ lineId: 'L9', tag: 'x', value: 1 }).allow).toBe(false);
  });
});

describe('L6 策略', () => {
  it('只读命中只读副本自动放行', () => {
    expect(evaluate({ action: { tier: 'read' }, target: { zone: 'dmz_readonly' } }).allow).toBe(true);
  });
  it('写入需审批', () => {
    const d = evaluate({
      action: { tier: 'write', kind: 'recipe_setpoint', value_in_clamp: true },
      target: { zone: 'ot_controlled_write' },
    });
    expect(d.require_approval).toBe(true);
    expect(d.allow).toBe(false);
  });
  it('物理控制/安全永远拒绝', () => {
    const d = evaluate({ action: { tier: 'safety' } });
    expect(d.allow).toBe(false);
    expect(d.deny_reason).toBeTruthy();
  });
});

describe('运行时权限（各规范）', () => {
  it('claude-code 放行 mcp__line_gateway__*', () => {
    const perms = { defaultMode: 'default', allow: ['mcp__line_gateway__*'], deny: ['WebFetch'] };
    expect(claudeCodeDecision(perms, 'mcp__line_gateway__propose_setpoint').allow).toBe(true);
    expect(claudeCodeDecision(perms, 'WebFetch').allow).toBe(false);
  });
  it('opencode read 放行 / edit 拒绝', () => {
    const perms = { read: 'allow', edit: 'deny' } as const;
    expect(openCodeDecision(perms, 'read_tag').allow).toBe(true);
    expect(openCodeDecision(perms, 'propose_setpoint').allow).toBe(false);
  });
  it('openclaw 三道闸：read 放行 / write 拒绝', () => {
    const gate = new Set(['read', 'web_search']);
    expect(openClawDecision(gate, 'read_tag').allow).toBe(true);
    expect(openClawDecision(gate, 'propose_setpoint').allow).toBe(false);
  });
});
