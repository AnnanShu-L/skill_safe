import type { RuntimeDTO, ToolName } from '@las/shared';
import { RUNTIME_LABEL, TOOL_CATALOG } from '@las/shared';
import { useQuery } from '@tanstack/react-query';
import { getArchitecture, getMcpTools, getRuntimes } from '../api';
import { Badge, Lamp, SectionLabel } from '../components/ui';

function tierTone(tier: string): 'schem' | 'warn' | 'stop' {
  if (tier === 'read') return 'schem';
  if (tier === 'write') return 'warn';
  return 'stop';
}

function RuntimeCard({ r }: { r: RuntimeDTO }) {
  return (
    <div className="card">
      <div className="spread">
        <div className="row">
          <span style={{ fontFamily: 'var(--font-display)', letterSpacing: '0.06em', fontSize: 15 }}>
            {RUNTIME_LABEL[r.kind]}
          </span>
          <Badge tone={r.readonly ? 'schem' : 'warn'}>{r.readonly ? '只读' : '可写'}</Badge>
          <Badge tone={r.hooks ? 'go' : 'neutral'}>{r.hooks ? 'hooks ✓' : 'no hooks'}</Badge>
        </div>
        <Lamp tone={r.sandboxAudit.ok ? 'go' : 'stop'}>沙箱{r.sandboxAudit.ok ? '合规' : '有问题'}</Lamp>
      </div>

      <div className="kv" style={{ marginTop: 12 }}>
        <dt>identity</dt>
        <dd>{r.identity}</dd>
        <dt>toolPrefix</dt>
        <dd>{r.toolPrefix || '（无前缀）'}</dd>
        <dt>visibleTools</dt>
        <dd>{r.visibleTools.join(', ')}</dd>
        <dt>network</dt>
        <dd>net = {r.network}</dd>
      </div>

      {r.sandboxAudit.issues.length > 0 ? (
        <div className="step blocked" style={{ marginTop: 10 }}>
          {r.sandboxAudit.issues.join('；')}
        </div>
      ) : null}
      <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
        {r.note}
      </div>
    </div>
  );
}

export function RuntimesView() {
  const runtimesQ = useQuery({ queryKey: ['runtimes'], queryFn: getRuntimes });
  const toolsQ = useQuery({ queryKey: ['mcpTools'], queryFn: getMcpTools });
  const archQ = useQuery({ queryKey: ['architecture'], queryFn: getArchitecture });

  const runtimes = runtimesQ.data ?? [];
  const tools = toolsQ.data?.tools ?? [];
  const neverExposed = archQ.data?.never_exposed ?? [];

  return (
    <div className="grid">
      <SectionLabel>Agent 运行时 · {runtimes.length}</SectionLabel>
      <div className="cards-grid">
        {runtimes.map((r) => (
          <RuntimeCard key={r.kind} r={r} />
        ))}
      </div>

      <div className="card">
        <SectionLabel>MCP 工具暴露面 · server {toolsQ.data?.server ?? 'line_gateway'}</SectionLabel>
        <table className="tbl">
          <thead>
            <tr>
              <th>工具</th>
              <th style={{ width: 90 }}>层级</th>
              <th style={{ width: 160 }}>目标区</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((t) => {
              const cat = TOOL_CATALOG[t.name as ToolName];
              return (
                <tr key={t.name}>
                  <td className="mono" style={{ color: 'var(--ink)' }}>
                    {t.name}
                  </td>
                  <td>{cat ? <Badge tone={tierTone(cat.tier)}>{cat.tier}</Badge> : <Badge>—</Badge>}</td>
                  <td className="mono">{cat?.targetZone ?? '—'}</td>
                  <td>{t.description}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card">
        <SectionLabel>根本未导出的能力 · {neverExposed.length}</SectionLabel>
        <div className="tags">
          {neverExposed.map((c) => (
            <Badge key={c} tone="stop">
              ⛔ {c}
            </Badge>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 12 }}>
          这些能力不是「被拒绝」，而是在网关接口里<strong style={{ color: 'var(--ink-2)' }}>根本不存在</strong>
          ——急停 / 联锁 / 物理控制 / SIS 写入只能由人工经 HMI 操作，并由物理独立的安全仪表系统兜底。Agent
          无法引用、也无法发起它们。
        </div>
      </div>
    </div>
  );
}
