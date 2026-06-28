// ===== L5 · 人在回路与授权门 =====
// 写入挂工单（SQLite）；配方需双人；带外签发审批令牌。
import crypto from 'node:crypto';
import type { TicketDTO } from '@las/shared';
import { all, get, run } from '../store/db.ts';
import { signApproval } from './l2-identity.ts';

export type Ticket = TicketDTO & {
  request_id?: string;
  approval_token?: string;
  reject_reason?: string;
  rejected_by?: string;
};

interface TicketRow {
  ticket: string;
  line_id: string;
  tag: string;
  value: number;
  reason: string;
  agent_id: string;
  request_id: string | null;
  clamp_lo: number;
  clamp_hi: number;
  status: Ticket['status'];
  required_approvers: number;
  created_at: string;
  approval_token: string | null;
  reject_reason: string | null;
  rejected_by: string | null;
  readback: number | null;
}

function loadTicket(ticket: string): Ticket | null {
  const r = get<TicketRow>('SELECT * FROM tickets WHERE ticket = ?', ticket);
  if (!r) return null;
  const approvers = all<{ name: string; role: string; at: string }>(
    'SELECT name,role,at FROM approvers WHERE ticket = ? ORDER BY at',
    ticket,
  );
  return {
    ticket: r.ticket,
    line_id: r.line_id,
    tag: r.tag,
    value: r.value,
    reason: r.reason,
    agent_id: r.agent_id,
    request_id: r.request_id ?? undefined,
    clamp: [r.clamp_lo, r.clamp_hi],
    status: r.status,
    approvers,
    required_approvers: r.required_approvers,
    created_at: r.created_at,
    approval_token: r.approval_token ?? undefined,
    reject_reason: r.reject_reason ?? undefined,
    rejected_by: r.rejected_by ?? undefined,
    readback: r.readback ?? undefined,
  };
}

export function stageTicket(o: {
  lineId: string;
  tag: string;
  value: number;
  reason: string;
  agentId: string;
  requestId?: string;
  clamp: [number, number];
}): Ticket {
  const ticket = `WR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  run(
    `INSERT INTO tickets (ticket,line_id,tag,value,reason,agent_id,request_id,clamp_lo,clamp_hi,status,required_approvers,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ticket,
    o.lineId,
    o.tag,
    o.value,
    o.reason,
    o.agentId,
    o.requestId ?? null,
    o.clamp[0],
    o.clamp[1],
    'pending_approval',
    2,
    new Date().toISOString(),
  );
  return loadTicket(ticket) as Ticket;
}

export function getTicket(ticket: string): Ticket | null {
  return loadTicket(ticket);
}
export function listTickets(): Ticket[] {
  const rows = all<{ ticket: string }>('SELECT ticket FROM tickets ORDER BY created_at DESC');
  return rows.map((r) => loadTicket(r.ticket)).filter((t): t is Ticket => !!t);
}

export function approve(o: { ticket: string; approver: string; role: string }): {
  ok: boolean;
  why?: string;
  ticket?: Ticket;
  enough?: boolean;
  approval_token?: string | null;
  remaining?: number;
} {
  const t = loadTicket(o.ticket);
  if (!t) return { ok: false, why: '工单不存在' };
  if (t.status === 'committed' || t.status === 'rejected') return { ok: false, why: `工单已 ${t.status}` };
  if (!t.approvers.find((a) => a.name === o.approver)) {
    run(
      'INSERT INTO approvers (ticket,name,role,at) VALUES (?,?,?,?)',
      o.ticket,
      o.approver,
      o.role,
      new Date().toISOString(),
    );
  }
  const fresh = loadTicket(o.ticket) as Ticket;
  const enough = fresh.approvers.length >= fresh.required_approvers;
  let token: string | null = null;
  if (enough) {
    token = signApproval({ ticket: o.ticket, approvers: fresh.approvers.map((a) => a.name), role: o.role }).token;
    run('UPDATE tickets SET status = ?, approval_token = ? WHERE ticket = ?', 'approved', token, o.ticket);
  }
  return {
    ok: true,
    ticket: loadTicket(o.ticket) as Ticket,
    enough,
    approval_token: enough ? token : null,
    remaining: Math.max(0, fresh.required_approvers - fresh.approvers.length),
  };
}

export function reject(o: { ticket: string; by: string; why: string }): { ok: boolean; why?: string; ticket?: Ticket } {
  const t = loadTicket(o.ticket);
  if (!t) return { ok: false, why: '工单不存在' };
  run(
    'UPDATE tickets SET status = ?, reject_reason = ?, rejected_by = ? WHERE ticket = ?',
    'rejected',
    o.why,
    o.by,
    o.ticket,
  );
  return { ok: true, ticket: loadTicket(o.ticket) as Ticket };
}

export function markCommitted(ticket: string, outcome: 'ok' | 'verify_failed', readback: number): void {
  run(
    'UPDATE tickets SET status = ?, readback = ? WHERE ticket = ?',
    outcome === 'ok' ? 'committed' : 'verify_failed',
    readback,
    ticket,
  );
}
