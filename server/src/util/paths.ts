// 解析仓库根（含 config/ skills/ data/）。dev(tsx) 与 build(dist) 目录深度不同，
// 故从当前文件向上查找含 config/zones.json 的目录，稳健可移植。
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function findRepoRoot(): string {
  if (process.env.LAS_ROOT) return process.env.LAS_ROOT;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(path.join(dir, 'config', 'zones.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export const REPO_ROOT = findRepoRoot();
export const CONFIG_DIR = path.join(REPO_ROOT, 'config');
export const SKILLS_DIR = path.join(REPO_ROOT, 'skills');
export const DATA_DIR = path.join(REPO_ROOT, 'data');
export const WEB_DIST = path.join(REPO_ROOT, 'web', 'dist');

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });

export function configPath(rel: string): string {
  return path.join(CONFIG_DIR, rel);
}
