// ===== 技能（Skill）管理 =====
// 技能 = 带 frontmatter 的 Markdown（对齐 Claude Code SKILL.md）。CRUD + 工具治理。
import { promises as fs, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { type Governance, NEVER_EXPOSED, type SkillDTO, type SkillMeta, TOOL_CATALOG } from '@las/shared';
import { SKILLS_DIR } from '../util/paths.ts';

if (!existsSync(SKILLS_DIR)) mkdirSync(SKILLS_DIR, { recursive: true });

export function parseFrontmatter(text: string): { meta: SkillMeta; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: SkillMeta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    let v: string | string[] = kv[2].trim();
    if (/^\[.*\]$/.test(v))
      v = v
        .slice(1, -1)
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    (meta as any)[kv[1]] = v;
  }
  return { meta, body: m[2] };
}
export function toFrontmatter(meta: SkillMeta, body: string): string {
  const lines = Object.entries(meta).map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(', ')}]` : v}`);
  return `---\n${lines.join('\n')}\n---\n${body || ''}`;
}
const slug = (s: string) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export function governSkill(meta: SkillMeta): Governance {
  const raw = meta['allowed-tools'];
  const tools = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const violations: string[] = [];
  for (const t of tools) {
    const bare = t.replace(/^mcp__line_gateway__/, '');
    if (NEVER_EXPOSED.includes(bare)) violations.push(`${t}：调用了从未导出的危险能力`);
    else if (!(bare in TOOL_CATALOG)) violations.push(`${t}：不在网关安全工具目录`);
  }
  return { tools, ok: violations.length === 0, violations };
}

export async function listSkills(): Promise<SkillDTO[]> {
  const out: SkillDTO[] = [];
  for (const name of await fs.readdir(SKILLS_DIR)) {
    const file = path.join(SKILLS_DIR, name, 'SKILL.md');
    if (!existsSync(file)) continue;
    const { meta, body } = parseFrontmatter(await fs.readFile(file, 'utf8'));
    out.push({ id: name, meta, body, governance: governSkill(meta) });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
export async function getSkill(id: string): Promise<SkillDTO | null> {
  const file = path.join(SKILLS_DIR, id, 'SKILL.md');
  if (!existsSync(file)) return null;
  const { meta, body } = parseFrontmatter(await fs.readFile(file, 'utf8'));
  return { id, meta, body, governance: governSkill(meta) };
}
export async function saveSkill(o: { id?: string | null; meta: SkillMeta; body: string }): Promise<SkillDTO | null> {
  const sid = o.id || slug(o.meta.name || 'skill');
  const dir = path.join(SKILLS_DIR, sid);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), toFrontmatter(o.meta, o.body), 'utf8');
  return getSkill(sid);
}
export async function deleteSkill(id: string): Promise<{ ok: boolean }> {
  const dir = path.join(SKILLS_DIR, id);
  if (existsSync(dir)) await fs.rm(dir, { recursive: true, force: true });
  return { ok: true };
}
