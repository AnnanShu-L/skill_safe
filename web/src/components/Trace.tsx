import type { TraceStep } from '@las/shared';
import { LAYER_NAME } from '@las/shared';

function reasonOf(detail?: Record<string, unknown>): string | null {
  if (!detail) return null;
  const r = detail.reason ?? detail.deny_reason;
  return typeof r === 'string' ? r : null;
}

export function Trace({ trace }: { trace: TraceStep[] }) {
  if (!trace || trace.length === 0) return null;
  const failed = trace.some((s) => !s.allow);
  return (
    <details className="trace" open={failed}>
      <summary>
        7 层决策链路 · {trace.length} 步{failed ? ' · 有阻断' : ''}
      </summary>
      <div className="trace-list">
        {trace.map((s, i) => {
          const reason = reasonOf(s.detail);
          return (
            <div key={i} className={`trace-step${s.allow ? '' : ' bad'}`}>
              <span className="layer-chip">{s.layer}</span>
              <span className="tname">{s.name}</span>
              <span className="tlayer">{LAYER_NAME[s.layer]}</span>
              <span className="tmark" style={{ color: s.allow ? 'var(--go)' : 'var(--stop)' }}>
                {s.allow ? '✓' : '✕'}
              </span>
              {!s.allow && reason ? <span className="treason">{reason}</span> : null}
            </div>
          );
        })}
      </div>
    </details>
  );
}
