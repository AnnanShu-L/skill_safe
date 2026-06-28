import type { AuditEntryDTO } from '@las/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAudit, getBreakers, killSwitch, verifyAudit } from '../api';
import { Badge, Lamp, SectionLabel, type Tone } from '../components/ui';

function outcomeTone(outcome: string | null): Tone {
  if (outcome === 'ok') return 'go';
  if (outcome === 'rejected' || outcome === 'verify_failed' || outcome === 'blocked') return 'stop';
  if (outcome === 'pending_approval') return 'warn';
  return 'neutral';
}

export function AuditView() {
  const qc = useQueryClient();
  const verifyQ = useQuery({ queryKey: ['audit', 'verify'], queryFn: verifyAudit });
  const breakersQ = useQuery({ queryKey: ['breakers'], queryFn: getBreakers });
  const auditQ = useQuery({ queryKey: ['audit'], queryFn: () => getAudit(60) });

  const v = verifyQ.data;
  const b = breakersQ.data;
  const entries = auditQ.data ?? [];

  const kill = useMutation({
    mutationFn: (on: boolean) => killSwitch(on),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['breakers'] }),
  });

  return (
    <div className="grid">
      <div className="cards-grid">
        <div className="card">
          <SectionLabel>审计哈希链</SectionLabel>
          {v ? (
            v.ok ? (
              <Lamp tone="go">哈希链完整 · {v.count} 条</Lamp>
            ) : (
              <Lamp tone="stop">
                链断裂 @ {v.brokenAt ?? '?'} · {v.why ?? '哈希不连续'}
              </Lamp>
            )
          ) : (
            <span className="muted">校验中…</span>
          )}
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
            每条记录链接前一条哈希，篡改任意一条都会断链。
          </div>
        </div>

        <div className="card">
          <SectionLabel>熔断器</SectionLabel>
          {b ? (
            <>
              <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
                <Lamp tone={b.killSwitch ? 'stop' : 'go'}>
                  Kill-Switch {b.killSwitch ? '已激活 · 写入冻结' : '正常'}
                </Lamp>
                <span className="badge">写入速率/1m · {b.writeRate1m}</span>
              </div>
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <Badge tone={b.tripped.length ? 'stop' : 'neutral'}>跳闸 {b.tripped.length}</Badge>
                <Badge tone={b.quarantined.length ? 'warn' : 'neutral'}>隔离 {b.quarantined.length}</Badge>
              </div>
              <div className="row" style={{ marginTop: 14 }}>
                <button
                  className={`btn sm ${b.killSwitch ? 'go' : 'stop'}`}
                  disabled={kill.isPending}
                  onClick={() => kill.mutate(!b.killSwitch)}
                >
                  {b.killSwitch ? '解除 Kill-Switch' : '⏻ 激活 Kill-Switch（冻结全部写入）'}
                </button>
              </div>
            </>
          ) : (
            <span className="muted">读取中…</span>
          )}
        </div>
      </div>

      <div className="card">
        <SectionLabel>近期审计事件 · {entries.length}</SectionLabel>
        <table className="tbl">
          <thead>
            <tr>
              <th style={{ width: 90 }}>时间</th>
              <th>动作</th>
              <th>工具</th>
              <th>目标</th>
              <th style={{ width: 70, textAlign: 'right' }}>值</th>
              <th style={{ width: 110 }}>结果</th>
              <th style={{ width: 130 }}>哈希</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e: AuditEntryDTO, i) => (
              <tr key={`${e.hash}-${i}`}>
                <td className="mono">{new Date(e.ts).toLocaleTimeString()}</td>
                <td>{e.action}</td>
                <td className="mono">{e.tool ?? '—'}</td>
                <td className="mono">
                  {e.target?.line_id ?? '—'}
                  {e.target?.tag ? ` · ${e.target.tag}` : ''}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {e.value ?? '—'}
                </td>
                <td>
                  <Lamp tone={outcomeTone(e.outcome)}>{e.outcome ?? '—'}</Lamp>
                </td>
                <td className="mono" style={{ color: 'var(--ink-3)' }}>
                  {e.hash.slice(0, 12)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
