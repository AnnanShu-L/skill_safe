// ===== SQLite 驱动（唯一与具体驱动耦合的文件）=====
// 用 Node 内置 node:sqlite（DatabaseSync），零原生编译。接口与 better-sqlite3 基本一致
// （prepare().get/all/run、exec），未来如需更换驱动只改本文件。
import { createRequire } from 'node:module';
import path from 'node:path';
import { DATA_DIR } from '../util/paths.ts';

// 经 createRequire 加载内置 node:sqlite，避免打包器/测试器对该较新内置模块做静态重写。
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

const DB_PATH = process.env.LAS_DB || path.join(DATA_DIR, 'line-agent-safe.db');

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// 轻量查询助手（统一 prepare 缓存）
const cache = new Map<string, ReturnType<typeof db.prepare>>();
function stmt(sql: string) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    cache.set(sql, s);
  }
  return s;
}
export function run(sql: string, ...params: unknown[]): void {
  stmt(sql).run(...(params as never[]));
}
export function get<T = any>(sql: string, ...params: unknown[]): T | undefined {
  return stmt(sql).get(...(params as never[])) as T | undefined;
}
export function all<T = any>(sql: string, ...params: unknown[]): T[] {
  return stmt(sql).all(...(params as never[])) as T[];
}

export function migrate(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, budget INTEGER NOT NULL,
      system TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, ord INTEGER NOT NULL,
      role TEXT NOT NULL, content TEXT NOT NULL, tokens INTEGER NOT NULL,
      meta TEXT, ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_sess ON messages(session_id, ord);
    CREATE TABLE IF NOT EXISTS llm_transcript (
      session_id TEXT NOT NULL, ord INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_llm_sess ON llm_transcript(session_id, ord);
    CREATE TABLE IF NOT EXISTS compactions (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, summarized INTEGER NOT NULL,
      freed_tokens INTEGER NOT NULL, summary TEXT NOT NULL, ts TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tickets (
      ticket TEXT PRIMARY KEY, line_id TEXT, tag TEXT, value REAL, reason TEXT,
      agent_id TEXT, request_id TEXT, clamp_lo REAL, clamp_hi REAL, status TEXT,
      required_approvers INTEGER, created_at TEXT, approval_token TEXT,
      reject_reason TEXT, rejected_by TEXT, readback REAL
    );
    CREATE TABLE IF NOT EXISTS approvers (
      ticket TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, request_id TEXT, agent_id TEXT,
      identity TEXT, action TEXT, tool TEXT, target TEXT, value REAL, clamp TEXT,
      decision TEXT, approver TEXT, outcome TEXT, src_ip TEXT, layer TEXT,
      prev_hash TEXT, hash TEXT
    );
    CREATE TABLE IF NOT EXISTS ot_kv ( k TEXT PRIMARY KEY, v TEXT NOT NULL );
  `);
}

migrate();
