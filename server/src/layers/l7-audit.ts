// ===== L7 · 可观测 · 审计 · 熔断 =====
// 审计入 SQLite（追加 + 哈希链 WORM）；速率/拒绝熔断；全局软急停。
import crypto from 'node:crypto';
import type { AuditEntryDTO, Layer } from '@las/shared';
import { all, get, run } from '../store/db.ts';

interface AuditRow {
  ts: string;
  request_id: string | null;
  agent_id: string | null;
  identity: string | null;
  action: string;
  tool: string | null;
  target: string | null;
  value: number | null;
  clamp: string | null;
  decision: string | null;
  approver: string | null;
  outcome: string | null;
  src_ip: string | null;
  layer: string | null;
  prev_hash: string;
  hash: string;
}

function bootstrapLastHash(): string {
  const row = get<{ hash: string }>('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1');
  return row?.hash ?? '0'.repeat(16);
}
let lastHash = bootstrapLastHash();

function hashOf(prevHash: string, body: unknown): string {
  return crypto
    .createHash('sha256')
    .update(prevHash + JSON.stringify(body))
    .digest('hex')
    .slice(0, 16);
}

export interface RecordInput {
  request_id?: string | null;
  agent_id?: string | null;
  identity?: string | null;
  action: string;
  tool?: string | null;
  target?: Record<string, unknown> | null;
  value?: number | null;
  clamp?: [number, number] | null;
  decision?: any;
  approver?: string[] | null;
  outcome?: string | null;
  src_ip?: string | null;
  layer?: Layer | string | null;
}

export interface AuditEntry extends AuditEntryDTO {
  identity: string | null;
}

export function record(event: RecordInput): AuditEntry {
  const body = {
    ts: new Date().toISOString(),
    request_id: event.request_id ?? null,
    agent_id: event.agent_id ?? null,
    identity: event.identity ?? null,
    action: event.action,
    tool: event.tool ?? null,
    target: event.target ?? null,
    value: event.value ?? null,
    clamp: event.clamp ?? null,
    decision: event.decision ?? null,
    approver: event.approver ?? null,
    outcome: event.outcome ?? null,
    src_ip: event.src_ip ?? null,
    layer: event.layer ?? null,
  };
  const prev_hash = lastHash;
  const hash = hashOf(prev_hash, body);
  run(
    `INSERT INTO audit (ts,request_id,agent_id,identity,action,tool,target,value,clamp,decision,approver,outcome,src_ip,layer,prev_hash,hash)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    body.ts,
    body.request_id,
    body.agent_id,
    body.identity,
    body.action,
    body.tool,
    JSON.stringify(body.target),
    body.value,
    JSON.stringify(body.clamp),
    JSON.stringify(body.decision),
    JSON.stringify(body.approver),
    body.outcome,
    body.src_ip,
    body.layer,
    prev_hash,
    hash,
  );
  lastHash = hash;
  const entry: AuditEntry = { ...body, prev_hash, hash } as AuditEntry;
  breakers.onEvent(entry);
  return entry;
}

function rowToEntry(r: AuditRow): AuditEntry {
  return {
    ts: r.ts,
    request_id: r.request_id,
    agent_id: r.agent_id,
    identity: r.identity,
    action: r.action,
    tool: r.tool,
    target: r.target ? JSON.parse(r.target) : null,
    value: r.value,
    outcome: r.outcome,
    layer: r.layer,
    prev_hash: r.prev_hash,
    hash: r.hash,
  };
}

export function recentAudit(limit = 100): AuditEntry[] {
  return all<AuditRow>('SELECT * FROM audit ORDER BY seq DESC LIMIT ?', limit).map(rowToEntry);
}

export function verifyChain(): { ok: boolean; count?: number; brokenAt?: number; why?: string } {
  const rows = all<AuditRow>('SELECT * FROM audit ORDER BY seq ASC');
  let prev = '0'.repeat(16);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const body = {
      ts: r.ts,
      request_id: r.request_id,
      agent_id: r.agent_id,
      identity: r.identity,
      action: r.action,
      tool: r.tool,
      target: r.target ? JSON.parse(r.target) : null,
      value: r.value,
      clamp: r.clamp ? JSON.parse(r.clamp) : null,
      decision: r.decision ? JSON.parse(r.decision) : null,
      approver: r.approver ? JSON.parse(r.approver) : null,
      outcome: r.outcome,
      src_ip: r.src_ip,
      layer: r.layer,
    };
    if (r.prev_hash !== prev) return { ok: false, brokenAt: i, why: 'prev_hash 不连续' };
    if (hashOf(r.prev_hash, body) !== r.hash) return { ok: false, brokenAt: i, why: 'hash 不匹配（内容被篡改）' };
    prev = r.hash;
  }
  return { ok: true, count: rows.length };
}

// ---- 熔断器 / 全局软急停（内存态）----
class Breakers {
  killSwitch = false;
  quarantined = new Set<string>();
  windows: { write: number[]; reject: { t: number; agent: string | null }[] } = { write: [], reject: [] };
  tripped: { name: string; effect: string; at: string }[] = [];

  onEvent(e: AuditEntry): void {
    const now = Date.parse(e.ts);
    if (e.action === 'write_request' || e.action === 'write_commit') this.windows.write.push(now);
    if (e.outcome === 'rejected' || e.outcome === 'blocked') this.windows.reject.push({ t: now, agent: e.agent_id });
    this.windows.write = this.windows.write.filter((t) => now - t < 60_000);
    this.windows.reject = this.windows.reject.filter((r) => now - r.t < 300_000);
    if (this.windows.write.length > 6) this.trip('write_rate', 'pause_writes');
    const byAgent: Record<string, number> = {};
    for (const r of this.windows.reject) if (r.agent) byAgent[r.agent] = (byAgent[r.agent] || 0) + 1;
    for (const [agent, n] of Object.entries(byAgent)) {
      if (n > 10) {
        this.quarantined.add(agent);
        this.trip('reject_rate', `quarantine ${agent}`);
      }
    }
  }
  trip(name: string, effect: string): void {
    this.tripped.unshift({ name, effect, at: new Date().toISOString() });
    this.tripped = this.tripped.slice(0, 50);
  }
  guard(agentId: string, tier: string): { allow: boolean; reason?: string } {
    if (this.killSwitch && (tier === 'write' || tier === 'physical_control'))
      return { allow: false, reason: '全局软急停已触发：所有写/控制被拒（只读保留）' };
    if (this.quarantined.has(agentId)) return { allow: false, reason: `Agent ${agentId} 已被熔断隔离` };
    return { allow: true };
  }
  status() {
    return {
      killSwitch: this.killSwitch,
      quarantined: [...this.quarantined],
      tripped: this.tripped.slice(0, 10),
      writeRate1m: this.windows.write.length,
    };
  }
}
export const breakers = new Breakers();
export function setKillSwitch(on: boolean): void {
  breakers.killSwitch = on;
  breakers.trip('kill_switch', on ? 'ENGAGED' : 'released');
}
export function releaseQuarantine(agentId: string): void {
  breakers.quarantined.delete(agentId);
}
