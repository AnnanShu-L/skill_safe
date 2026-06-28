// ===== L3 · 运行时沙箱 =====
import type { RuntimeKind, SandboxProfile } from '@las/shared';

export const SANDBOX_PROFILES: Record<string, SandboxProfile> = {
  default: {
    user: '65534:65534',
    readOnlyRootfs: true,
    capDrop: ['ALL'],
    noNewPrivileges: true,
    network: 'egress-allowlist-only',
    pidsLimit: 256,
    memory: '2g',
    cpus: 1.5,
    seccomp: 'strict',
    ephemeral: true,
  },
  hardened: {
    user: '65534:65534',
    readOnlyRootfs: true,
    capDrop: ['ALL'],
    noNewPrivileges: true,
    network: 'none',
    pidsLimit: 128,
    memory: '1g',
    cpus: 1.0,
    seccomp: 'strict',
    ephemeral: true,
  },
};

export function sandboxFor(kind: RuntimeKind): SandboxProfile {
  return kind === 'openclaw' ? SANDBOX_PROFILES.hardened : SANDBOX_PROFILES.default;
}

export function auditSandbox(p: SandboxProfile): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (p.user === 'root' || p.user === '0:0') issues.push('以 root 运行');
  if (!p.readOnlyRootfs) issues.push('根文件系统可写');
  if (!p.capDrop?.includes('ALL')) issues.push('未丢弃全部能力');
  if (p.network !== 'none' && p.network !== 'egress-allowlist-only') issues.push('网络未收敛');
  return { ok: issues.length === 0, issues };
}
