// ===== L1 · 区域与管道隔离 =====
// default-deny 管道；红线（Agent→OT、任何→SIS）一律拒绝并告警。
import { zonesConfig } from '../util/config.ts';

export interface ConduitResult {
  allow: boolean;
  redline?: string;
  action?: string;
  reason: string;
}

export function evaluateConduit(q: { from: string; to: string; port?: number }): ConduitResult {
  for (const rl of zonesConfig.conduits.redlines) {
    const m = rl.match;
    if ((!m.from || m.from === q.from) && (!m.to || m.to === q.to)) {
      return { allow: false, redline: rl.id, action: rl.action, reason: rl.note };
    }
  }
  for (const c of zonesConfig.conduits.allow) {
    if (c.from !== q.from || c.to !== q.to) continue;
    if (q.port != null) {
      const ports = c.ports || (c.port != null ? [c.port] : null);
      if (ports && !ports.includes(q.port)) continue;
    }
    return { allow: true, reason: `经受控管道 ${q.from}→${q.to}` };
  }
  return { allow: false, reason: `无受控管道：${q.from}→${q.to}（default-deny）` };
}

export { zonesConfig };
