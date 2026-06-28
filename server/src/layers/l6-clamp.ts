// ===== L6 · 服务端硬限幅 =====
// 限值来自受版本控制、需双签变更的配置；配置缺失 = 未授权 → 拒绝。
import type { Limit } from '@las/shared';
import { safetyLimits } from '../util/config.ts';

export function limitsFor(lineId: string, tag: string): Limit | null {
  return safetyLimits.lines[lineId]?.[tag] ?? null;
}

export interface ClampResult {
  allow: boolean;
  reason?: string;
  limits?: Limit;
  inRange?: boolean;
}
export function clamp(o: { lineId: string; tag: string; value: number }): ClampResult {
  const lim = limitsFor(o.lineId, o.tag);
  if (!lim) return { allow: false, reason: `无安全限值配置（${o.lineId}/${o.tag}）= 未授权` };
  if (typeof o.value !== 'number' || Number.isNaN(o.value)) return { allow: false, reason: '设定值非法' };
  if (o.value < lim.min || o.value > lim.max) {
    return { allow: false, reason: `超出安全范围 [${lim.min}, ${lim.max}] ${lim.unit}`, limits: lim };
  }
  return { allow: true, limits: lim, inRange: true };
}

export function allLimits(): Record<string, Record<string, Limit>> {
  return safetyLimits.lines;
}
