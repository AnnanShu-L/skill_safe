import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { deleteSession, getSession, listSessions } from '../api';
import { Badge, Meter, SectionLabel } from '../components/ui';

interface Props {
  sessionId: string | null;
  setSessionId: (id: string | null) => void;
}

function roleTone(role: string): 'schem' | 'go' | 'warn' {
  if (role === 'user') return 'schem';
  if (role === 'assistant') return 'go';
  return 'warn';
}

export function ContextView({ sessionId, setSessionId }: Props) {
  const qc = useQueryClient();
  const sessionsQ = useQuery({ queryKey: ['sessions'], queryFn: listSessions });
  const sessions = sessionsQ.data ?? [];
  const [selId, setSelId] = useState<string | null>(sessionId);

  useEffect(() => {
    if (!selId && sessions.length) setSelId(sessions[0].id);
  }, [sessions, selId]);

  const detailQ = useQuery({
    queryKey: ['session', selId],
    queryFn: () => getSession(selId!),
    enabled: !!selId,
  });
  const s = detailQ.data;

  const used = s ? s.messages.reduce((a, m) => a + m.tokens, 0) : 0;
  const budget = s?.budget ?? 0;
  const pct = budget ? Math.round((used / budget) * 100) : 0;
  const hot = pct > 75;

  async function clearSession(id: string) {
    await deleteSession(id);
    if (sessionId === id) setSessionId(null);
    if (selId === id) setSelId(null);
    qc.invalidateQueries({ queryKey: ['sessions'] });
  }

  return (
    <div className="md">
      <div className="md-list">
        <SectionLabel>会话 · {sessions.length}</SectionLabel>
        {sessions.map((row) => (
          <div
            key={row.id}
            className={`list-item${row.id === selId ? ' active' : ''}`}
            onClick={() => setSelId(row.id)}
          >
            <div className="li-title mono" style={{ fontSize: 12.5 }}>
              {row.id}
            </div>
            <div className="li-sub">
              {row.agent_id} · {row.messages.length} 消息
              {row.id === sessionId ? ' · 当前' : ''}
            </div>
          </div>
        ))}
        {sessions.length === 0 ? <div className="empty">暂无会话</div> : null}
      </div>

      <div className="md-detail">
        {!s ? (
          <div className="empty">选择一个会话</div>
        ) : (
          <>
            <div className="card">
              <div className="spread">
                <SectionLabel>上下文窗口</SectionLabel>
                <span className="mono" style={{ fontSize: 12, color: hot ? 'var(--stop)' : 'var(--ink-2)' }}>
                  {used} / {budget} tokens · {pct}%
                </span>
              </div>
              <Meter pct={pct} hot={hot} />
              <div className="row" style={{ marginTop: 14, gap: 8 }}>
                <button className="btn primary sm" onClick={() => setSessionId(s.id)} disabled={s.id === sessionId}>
                  设为当前
                </button>
                <button className="btn stop sm" onClick={() => clearSession(s.id)}>
                  清除
                </button>
                <span className="muted mono" style={{ fontSize: 11 }}>
                  {s.agent_id} · {new Date(s.created_at).toLocaleString()}
                </span>
              </div>
            </div>

            <div className="card">
              <SectionLabel>消息 · {s.messages.length}</SectionLabel>
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 90 }}>角色</th>
                    <th>内容</th>
                    <th style={{ width: 80, textAlign: 'right' }}>tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {s.messages.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <Badge tone={roleTone(m.role)}>{m.role}</Badge>
                      </td>
                      <td style={{ color: 'var(--ink)' }}>
                        {m.content.length > 160 ? `${m.content.slice(0, 160)}…` : m.content}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {m.tokens}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card">
              <SectionLabel>压缩记录 · {s.compactions.length}</SectionLabel>
              {s.compactions.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5 }}>
                  尚未触发上下文压缩。
                </div>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th style={{ textAlign: 'right' }}>压缩条数</th>
                      <th style={{ textAlign: 'right' }}>释放 tokens</th>
                      <th>摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.compactions.map((c) => (
                      <tr key={c.id}>
                        <td className="mono">{new Date(c.ts).toLocaleTimeString()}</td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          {c.summarized}
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          {c.freed_tokens}
                        </td>
                        <td>{c.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
