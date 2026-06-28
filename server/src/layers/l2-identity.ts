// ===== L2 · 身份与最小权限 =====
// 每运行时独立服务身份 + 短时 HMAC 令牌（模拟 OIDC/Vault），可吊销；审批令牌签发/校验。
import crypto from 'node:crypto';

const SECRET = process.env.GATEWAY_SECRET || 'dev-only-secret-change-me';
const revoked = new Set<string>();

export interface TokenPayload {
  agent_id: string;
  identity: string;
  env: string;
  iat: number;
  exp: number;
  jti: string;
}

export function issueToken(o: { agentId: string; identity?: string; env?: string; ttlMs?: number }): {
  token: string;
  payload: TokenPayload;
} {
  const payload: TokenPayload = {
    agent_id: o.agentId,
    identity: o.identity || `spiffe://factory/agent/${o.agentId}`,
    env: o.env || 'prod',
    iat: Date.now(),
    exp: Date.now() + (o.ttlMs ?? 30 * 60 * 1000),
    jti: crypto.randomUUID(),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return { token: `${body}.${sig}`, payload };
}

export interface VerifyResult {
  valid: boolean;
  reason?: string;
  subject?: TokenPayload;
}
export function verifyToken(token: string | undefined): VerifyResult {
  if (!token) return { valid: false, reason: '缺少令牌' };
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return { valid: false, reason: '令牌格式错误' };
  const expect = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) {
    return { valid: false, reason: '签名不匹配' };
  }
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: '载荷解析失败' };
  }
  if (Date.now() > payload.exp) return { valid: false, reason: '令牌已过期' };
  if (revoked.has(payload.jti)) return { valid: false, reason: '令牌已被吊销' };
  return { valid: true, subject: payload };
}
export function revokeToken(jti: string): void {
  revoked.add(jti);
}

export function signApproval(o: { ticket: string; approvers: string[]; role: string; ttlMs?: number }): {
  token: string;
} {
  const payload = {
    ticket: o.ticket,
    approvers: o.approvers,
    approver_role: o.role,
    iat: Date.now(),
    exp: Date.now() + (o.ttlMs ?? 10 * 60 * 1000),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', `${SECRET}:approval`).update(body).digest('base64url');
  return { token: `${body}.${sig}` };
}
export interface ApprovalCheck {
  ok: boolean;
  why?: string;
  ticket?: string;
  approvers?: string[];
  approver_role?: string;
  exp?: number;
}
export function verifyApproval(token: string, ticket?: string): ApprovalCheck {
  try {
    const [body, sig] = String(token).split('.');
    const expect = crypto.createHmac('sha256', `${SECRET}:approval`).update(body).digest('base64url');
    if (sig !== expect) return { ok: false, why: '审批签名无效' };
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (Date.now() > p.exp) return { ok: false, why: '审批令牌已过期' };
    if (ticket && p.ticket !== ticket) return { ok: false, why: '审批令牌与工单不匹配' };
    return { ok: true, ...p };
  } catch {
    return { ok: false, why: '审批令牌解析失败' };
  }
}
