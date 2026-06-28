import type { UsageDTO } from '@las/shared';
import { type ReactNode, useState } from 'react';
import { Meter } from './components/ui';
import { ApprovalsView } from './views/ApprovalsView';
import { AuditView } from './views/AuditView';
import { ChatView } from './views/ChatView';
import { ContextView } from './views/ContextView';
import { ExplorerView } from './views/ExplorerView';
import { RuntimesView } from './views/RuntimesView';
import { SkillsView } from './views/SkillsView';

export type ViewId = 'chat' | 'skills' | 'context' | 'approvals' | 'audit' | 'runtimes' | 'explorer';

interface NavDef {
  id: ViewId;
  icon: string;
  label: string;
  title: string;
  meta: string;
}

const NAV: NavDef[] = [
  {
    id: 'chat',
    icon: '◇',
    label: '聊天·检查链路',
    title: '聊天 · 检查链路',
    meta: 'agent ↔ 安全网关 · 流式七层决策可视化',
  },
  { id: 'skills', icon: '◈', label: '技能管理', title: '技能管理', meta: 'SKILL.md 治理 · allowed-tools 越权检查' },
  { id: 'context', icon: '▤', label: '上下文管理', title: '上下文管理', meta: '会话上下文窗口 · 令牌预算 · 压缩记录' },
  {
    id: 'approvals',
    icon: '✓',
    label: '人工审批',
    title: '人工审批 · 工单',
    meta: 'L5 人在回路 · 双人审批 + 二次确认下发',
  },
  { id: 'audit', icon: '▦', label: '审计·熔断', title: '审计 · 熔断', meta: 'L7 哈希链审计 · kill-switch 熔断' },
  {
    id: 'runtimes',
    icon: '⬡',
    label: '运行时与策略',
    title: '运行时与策略',
    meta: '三种 Agent 运行时 · 沙箱 · 工具暴露面',
  },
  { id: 'explorer', icon: '◎', label: '架构浏览', title: '架构浏览', meta: '产线 AI Agent 安全架构 · 交互式' },
];

const SESSION_KEY = 'las.sessionId';

export function App() {
  const [view, setView] = useState<ViewId>('chat');
  const [sessionId, setSessionIdState] = useState<string | null>(() => localStorage.getItem(SESSION_KEY));
  const [usage, setUsage] = useState<UsageDTO | null>(null);

  const setSessionId = (id: string | null) => {
    if (id) localStorage.setItem(SESSION_KEY, id);
    else localStorage.removeItem(SESSION_KEY);
    setSessionIdState(id);
  };

  const nav = NAV.find((n) => n.id === view)!;

  let body: ReactNode = null;
  switch (view) {
    case 'chat':
      body = (
        <ChatView
          sessionId={sessionId}
          setSessionId={setSessionId}
          onUsage={setUsage}
          goApprovals={() => setView('approvals')}
        />
      );
      break;
    case 'skills':
      body = <SkillsView />;
      break;
    case 'context':
      body = <ContextView sessionId={sessionId} setSessionId={setSessionId} />;
      break;
    case 'approvals':
      body = <ApprovalsView />;
      break;
    case 'audit':
      body = <AuditView />;
      break;
    case 'runtimes':
      body = <RuntimesView />;
      break;
    case 'explorer':
      body = <ExplorerView />;
      break;
  }

  const hot = usage ? usage.pct > 75 : false;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="glyph" />
          <div>
            <div className="name">Line Agent</div>
            <div className="sub">安全控制台 v3</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <div key={n.id} className={`nav-item${n.id === view ? ' active' : ''}`} onClick={() => setView(n.id)}>
              <span className="ic">{n.icon}</span>
              <span className="lbl">{n.label}</span>
            </div>
          ))}
        </nav>
        <div className="nav-foot">
          backend :8080
          <br />
          {sessionId ? `sess ${sessionId.slice(0, 12)}` : '无会话'}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <h1>{nav.title}</h1>
            <div className="meta">{nav.meta}</div>
          </div>
          <div className="right">
            {view === 'chat' && usage ? (
              <div style={{ minWidth: 200 }}>
                <div className="spread" style={{ marginBottom: 4 }}>
                  <span className="label">上下文</span>
                  <span className="mono" style={{ fontSize: 11, color: hot ? 'var(--stop)' : 'var(--ink-2)' }}>
                    {usage.used}/{usage.budget} · {usage.pct}%{usage.compactions ? ` · 压缩×${usage.compactions}` : ''}
                  </span>
                </div>
                <Meter pct={usage.pct} hot={hot} />
              </div>
            ) : null}
          </div>
        </header>
        {view === 'chat' || view === 'explorer' ? (
          <div className="view">{body}</div>
        ) : (
          <div className="view pad">{body}</div>
        )}
      </div>
    </div>
  );
}
