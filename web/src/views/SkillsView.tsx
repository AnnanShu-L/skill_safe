import type { Governance, SkillDTO, SkillMeta } from '@las/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { deleteSkill, listSkills, previewGovernance, saveSkill } from '../api';
import { Badge, SectionLabel } from '../components/ui';

const TIERS = ['read', 'write', 'physical_control', 'safety'];

interface Draft {
  id: string;
  name: string;
  description: string;
  tier: string;
  tools: string; // comma-separated input
  body: string;
  isNew: boolean;
}

function toolsArray(s: string): string[] {
  return s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function draftFromSkill(s: SkillDTO): Draft {
  const at = s.meta['allowed-tools'];
  const tools = Array.isArray(at) ? at.join(', ') : typeof at === 'string' ? at : '';
  return {
    id: s.id,
    name: s.meta.name ?? s.id,
    description: s.meta.description ?? '',
    tier: s.meta.tier ?? 'read',
    tools,
    body: s.body,
    isNew: false,
  };
}

function GovBadges({ gov }: { gov: Governance }) {
  return <Badge tone={gov.ok ? 'go' : 'stop'}>{gov.ok ? '已治理 ✓' : '越权 ✕'}</Badge>;
}

export function SkillsView() {
  const qc = useQueryClient();
  const skillsQ = useQuery({ queryKey: ['skills'], queryFn: listSkills });
  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gov, setGov] = useState<Governance | null>(null);

  const skills = skillsQ.data ?? [];
  const selected = skills.find((s) => s.id === selId) ?? null;

  // default-select first skill
  useEffect(() => {
    if (!selId && skills.length) setSelId(skills[0].id);
  }, [skills, selId]);

  // load draft when selection changes (and not editing a new one)
  useEffect(() => {
    if (selected && (!draft || draft.id !== selected.id)) {
      setDraft(draftFromSkill(selected));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, selected]);

  const metaForPreview: SkillMeta | null = useMemo(() => {
    if (!draft) return null;
    return { name: draft.name, tier: draft.tier, 'allowed-tools': toolsArray(draft.tools) };
  }, [draft]);

  // live governance preview as tools/tier change
  useEffect(() => {
    if (!metaForPreview) return;
    let cancelled = false;
    previewGovernance(metaForPreview)
      .then((g) => {
        if (!cancelled) setGov(g);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [metaForPreview]);

  const save = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('no draft');
      const meta: SkillMeta = {
        name: draft.name,
        description: draft.description,
        tier: draft.tier,
        'allowed-tools': toolsArray(draft.tools),
      };
      return saveSkill({ id: draft.isNew ? draft.name : draft.id, meta, body: draft.body });
    },
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['skills'] });
      setSelId(s.id);
      setDraft(draftFromSkill(s));
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteSkill(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['skills'] });
      setSelId(null);
      setDraft(null);
    },
  });

  function newSkill() {
    setSelId(null);
    setDraft({
      id: '',
      name: 'new-skill',
      description: '',
      tier: 'read',
      tools: 'get_oee, read_tag',
      body: '\n# 新技能\n\n描述其用途与红线。\n',
      isNew: true,
    });
  }

  return (
    <div className="md">
      <div className="md-list">
        <button className="btn primary sm" onClick={newSkill}>
          + 新建技能
        </button>
        {skills.map((s) => (
          <div
            key={s.id}
            className={`list-item${s.id === selId && draft && !draft.isNew ? ' active' : ''}`}
            onClick={() => {
              setSelId(s.id);
              setDraft(draftFromSkill(s));
            }}
          >
            <div className="li-title">{s.meta.name ?? s.id}</div>
            <div className="li-sub">{s.meta.description}</div>
            <div className="tags">
              <GovBadges gov={s.governance} />
              <Badge tone={s.meta.tier === 'read' ? 'schem' : 'warn'}>{s.meta.tier}</Badge>
              {s.governance.tools.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="md-detail">
        {!draft ? (
          <div className="empty">选择一个技能查看与编辑</div>
        ) : (
          <>
            <div className="card">
              <div className="spread" style={{ marginBottom: 12 }}>
                <SectionLabel>编辑技能</SectionLabel>
                <div className="row">
                  {gov ? <GovBadges gov={gov} /> : null}
                  {!draft.isNew ? (
                    <button className="btn stop sm" onClick={() => remove.mutate(draft.id)} disabled={remove.isPending}>
                      删除
                    </button>
                  ) : null}
                  <button className="btn go sm" onClick={() => save.mutate()} disabled={save.isPending}>
                    {save.isPending ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>

              <div className="field">
                <span className="label">名称</span>
                <input
                  className="fld"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="field">
                <span className="label">描述</span>
                <input
                  className="fld"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>
              <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                <div className="field" style={{ flex: '0 0 180px' }}>
                  <span className="label">层级 tier</span>
                  <select
                    className="fld"
                    value={draft.tier}
                    onChange={(e) => setDraft({ ...draft, tier: e.target.value })}
                  >
                    {TIERS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <span className="label">allowed-tools（逗号分隔）</span>
                  <input
                    className="fld mono"
                    value={draft.tools}
                    onChange={(e) => setDraft({ ...draft, tools: e.target.value })}
                  />
                </div>
              </div>

              {gov && gov.violations.length > 0 ? (
                <div className="step blocked" style={{ marginBottom: 12 }}>
                  ⛔ 越权工具：{gov.violations.join('、')} — 超出 {draft.tier} 层级允许范围
                </div>
              ) : null}

              <div className="field">
                <span className="label">SKILL.md 正文</span>
                <textarea
                  className="fld"
                  rows={12}
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
              </div>
            </div>

            {selected && !draft.isNew ? (
              <div className="card">
                <SectionLabel>SKILL.md · 渲染预览</SectionLabel>
                <pre className="body">{selected.body}</pre>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
