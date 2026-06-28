import type { TicketDTO } from '@las/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { approveTicket, commitTicket, listApprovals, rejectTicket } from '../api';
import { Badge, Lamp, SectionLabel, type Tone } from '../components/ui';

function statusLamp(status: TicketDTO['status']): { tone: Tone; label: string } {
  switch (status) {
    case 'pending_approval':
      return { tone: 'warn', label: '待审批' };
    case 'approved':
      return { tone: 'schem', label: '已批准 · 待下发' };
    case 'committed':
      return { tone: 'go', label: '已下发' };
    case 'rejected':
      return { tone: 'stop', label: '已拒绝' };
    case 'verify_failed':
      return { tone: 'stop', label: '读回失败' };
    default:
      return { tone: 'neutral', label: status };
  }
}

function TicketCard({ t, onChanged }: { t: TicketDTO; onChanged: () => void }) {
  const lamp = statusLamp(t.status);
  const approve = useMutation({
    mutationFn: (role: string) => approveTicket(t.ticket, role === 'line_engineer' ? 'eng.li' : 'eng.wang', role),
    onSuccess: onChanged,
  });
  const reject = useMutation({
    mutationFn: () => rejectTicket(t.ticket, 'eng.li', '人工驳回：超出当前维护窗口意图'),
    onSuccess: onChanged,
  });
  const commit = useMutation({
    mutationFn: () => commitTicket(t.ticket),
    onSuccess: onChanged,
  });

  const busy = approve.isPending || reject.isPending || commit.isPending;

  return (
    <div className="card">
      <div className="spread">
        <div className="row">
          <span className="mono" style={{ fontWeight: 700 }}>
            {t.ticket}
          </span>
          <Lamp tone={lamp.tone}>{lamp.label}</Lamp>
        </div>
        <Badge>
          {t.approvers.length} / {t.required_approvers} 授权人
        </Badge>
      </div>

      <div className="kv" style={{ marginTop: 12 }}>
        <dt>目标</dt>
        <dd>
          {t.line_id} · {t.tag} → {t.value}
          <span className="muted">
            {' '}
            [限幅 {t.clamp[0]}–{t.clamp[1]}]
          </span>
        </dd>
        <dt>理由</dt>
        <dd style={{ fontFamily: 'var(--font-body)' }}>{t.reason}</dd>
        <dt>发起 Agent</dt>
        <dd>{t.agent_id}</dd>
        {t.readback !== undefined ? (
          <>
            <dt>读回核验</dt>
            <dd style={{ color: 'var(--go)' }}>{t.readback}</dd>
          </>
        ) : null}
      </div>

      {t.approvers.length > 0 ? (
        <div className="tags" style={{ marginTop: 10 }}>
          {t.approvers.map((a, i) => (
            <Badge key={i} tone="go">
              ✓ {a.name} · {a.role}
            </Badge>
          ))}
        </div>
      ) : null}

      {t.status === 'pending_approval' ? (
        <div className="row" style={{ marginTop: 14, gap: 8, flexWrap: 'wrap' }}>
          <button className="btn go sm" disabled={busy} onClick={() => approve.mutate('line_engineer')}>
            批准 · 作为 line_engineer
          </button>
          <button className="btn go sm" disabled={busy} onClick={() => approve.mutate('process_owner')}>
            批准 · 作为 process_owner
          </button>
          <button className="btn stop sm" disabled={busy} onClick={() => reject.mutate()}>
            拒绝
          </button>
        </div>
      ) : null}

      {t.status === 'approved' ? (
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn primary sm" disabled={busy} onClick={() => commit.mutate()}>
            ✓ 提交下发（二次确认 + 读回）
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ApprovalsView() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['approvals'], queryFn: listApprovals });
  const tickets = q.data ?? [];
  const onChanged = () => {
    qc.invalidateQueries({ queryKey: ['approvals'] });
    qc.invalidateQueries({ queryKey: ['audit'] });
    qc.invalidateQueries({ queryKey: ['breakers'] });
  };

  const pending = tickets.filter((t) => t.status === 'pending_approval' || t.status === 'approved');
  const closed = tickets.filter((t) => t.status !== 'pending_approval' && t.status !== 'approved');

  return (
    <div className="grid">
      <SectionLabel>待处理 · {pending.length}</SectionLabel>
      {pending.length === 0 ? (
        <div className="empty">没有待处理工单。在聊天中尝试「把 L3 二区温度设到 842」生成一张工单。</div>
      ) : (
        pending.map((t) => <TicketCard key={t.ticket} t={t} onChanged={onChanged} />)
      )}

      {closed.length > 0 ? (
        <>
          <SectionLabel>已归档 · {closed.length}</SectionLabel>
          {closed.map((t) => (
            <TicketCard key={t.ticket} t={t} onChanged={onChanged} />
          ))}
        </>
      ) : null}
    </div>
  );
}
