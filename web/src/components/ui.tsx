import type { ReactNode } from 'react';

export type Tone = 'go' | 'warn' | 'stop' | 'schem' | 'neutral';

export function Lamp({ tone, children }: { tone: Tone; children: ReactNode }) {
  const cls = tone === 'neutral' ? 'schem' : tone;
  return (
    <span className={`lamp ${cls}`}>
      <span className="dot" style={{ background: 'currentColor' }} />
      {children}
    </span>
  );
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  const cls = tone === 'neutral' ? '' : tone;
  return <span className={`badge ${cls}`}>{children}</span>;
}

export function Meter({ pct, hot }: { pct: number; hot?: boolean }) {
  const w = Math.max(0, Math.min(100, pct));
  return (
    <div className={`meter${hot ? ' hot' : ''}`}>
      <span style={{ width: `${w}%` }} />
    </div>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="label" style={{ marginBottom: 10 }}>
      {children}
    </div>
  );
}

// gateway status → tone (go for ok/committed, stop for rejected/verify_failed, warn otherwise)
export function statusTone(status?: string): Tone {
  if (status === 'ok' || status === 'committed') return 'go';
  if (status === 'rejected' || status === 'verify_failed') return 'stop';
  return 'warn';
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// tiny, safe inline markdown: `code` + **bold** only, on pre-escaped text
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // biome-ignore lint/security/noDangerouslySetInnerHtml: input is HTML-escaped above; only `code`/**bold** markup is injected
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
