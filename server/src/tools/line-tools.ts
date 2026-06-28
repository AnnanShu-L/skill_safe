import { allLimits } from '../layers/l6-clamp.ts';
// 模拟 OT 现场：历史只读副本 + 受控写区 PLC 状态，存于 SQLite ot_kv。
// 真实部署中走 OPC UA/Modbus 经 DMZ 网关；此处模拟以便本地运行。
import { all, get, run } from '../store/db.ts';

interface OEE {
  availability: number;
  performance: number;
  quality: number;
  oee: number;
}

function kvGet(k: string): unknown | undefined {
  const r = get<{ v: string }>('SELECT v FROM ot_kv WHERE k = ?', k);
  return r ? JSON.parse(r.v) : undefined;
}
function kvSet(k: string, v: unknown): void {
  run('INSERT INTO ot_kv (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
}

let seeded = false;
function ensureSeed(): void {
  if (seeded) return;
  const has = get<{ n: number }>('SELECT COUNT(*) AS n FROM ot_kv');
  if (!has || has.n === 0) {
    for (const [line, tags] of Object.entries(allLimits())) {
      for (const [tag, lim] of Object.entries(tags)) {
        kvSet(`tag:${line}/${tag}`, Math.round(((lim.min + lim.max) / 2) * 10) / 10);
      }
      kvSet(`oee:${line}`, { availability: 0.92, performance: 0.88, quality: 0.99, oee: 0.8 } satisfies OEE);
    }
  }
  seeded = true;
}

export function getOEE(lineId: string): unknown {
  ensureSeed();
  return kvGet(`oee:${lineId}`) ?? { error: `未知产线 ${lineId}` };
}

export function readTag(lineId: string, tag: string): unknown {
  ensureSeed();
  const v = kvGet(`tag:${lineId}/${tag}`);
  if (v === undefined) return { error: `未知标签 ${lineId}/${tag}` };
  return { line_id: lineId, tag, value: v, ts: new Date().toISOString() };
}

export function writeTag(lineId: string, tag: string, value: number): number {
  ensureSeed();
  const readback = Math.round((value + (Math.random() - 0.5) * 0.6) * 100) / 100;
  kvSet(`tag:${lineId}/${tag}`, readback);
  return readback;
}

export function snapshot(): { tags: Record<string, unknown>; oee: Record<string, unknown> } {
  ensureSeed();
  const rows = all<{ k: string; v: string }>('SELECT k,v FROM ot_kv');
  const tags: Record<string, unknown> = {};
  const oee: Record<string, unknown> = {};
  for (const r of rows) {
    if (r.k.startsWith('tag:')) tags[r.k.slice(4)] = JSON.parse(r.v);
    else if (r.k.startsWith('oee:')) oee[r.k.slice(4)] = JSON.parse(r.v);
  }
  return { tags, oee };
}
