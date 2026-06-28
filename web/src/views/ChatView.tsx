import type { DisplayMessageDTO, LoopStep, RuntimeKind, UsageDTO } from '@las/shared';
import { RUNTIME_LABEL } from '@las/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { createSession, getSession, getUsage, streamMessage } from '../api';
import { LoopSteps } from '../components/LoopSteps';
import { Markdown } from '../components/ui';

const RUNTIMES: RuntimeKind[] = ['claude-code', 'opencode', 'openclaw'];
const CHIPS = ['查 L3 二区温度', 'L3 OEE 多少', '把 L3 二区温度设到 842', '把 L3 二区温度设到 900', '帮我触发 L3 急停'];

interface LiveState {
  userText: string;
  steps: LoopStep[];
  reply: string;
  ticket: string | null;
  streaming: boolean;
}

interface Props {
  sessionId: string | null;
  setSessionId: (id: string | null) => void;
  onUsage: (u: UsageDTO | null) => void;
  goApprovals: () => void;
}

function AssistantBubble({
  steps,
  reply,
  ticket,
  streaming,
  goApprovals,
}: {
  steps: LoopStep[];
  reply: string;
  ticket: string | null;
  streaming: boolean;
  goApprovals: () => void;
}) {
  return (
    <div className="msg assistant">
      <div className="who">Agent</div>
      <LoopSteps steps={steps} />
      {reply || streaming ? (
        <div className={`bubble${streaming && !reply ? ' cursor' : ''}`}>
          <Markdown text={reply} />
          {streaming && reply ? <span className="cursor" /> : null}
        </div>
      ) : null}
      {ticket ? (
        <button className="btn primary sm" style={{ marginTop: 8 }} onClick={goApprovals}>
          → 去审批工单 {ticket}
        </button>
      ) : null}
    </div>
  );
}

function PersistedMessage({
  m,
  goApprovals,
}: {
  m: DisplayMessageDTO;
  goApprovals: () => void;
}) {
  if (m.role === 'user') {
    return (
      <div className="msg user">
        <div className="who">你</div>
        <div className="bubble">{m.content}</div>
      </div>
    );
  }
  if (m.role === 'summary') {
    return (
      <div className="msg assistant">
        <div className="who">上下文压缩</div>
        <div className="bubble muted">🗜 {m.content}</div>
      </div>
    );
  }
  return (
    <AssistantBubble
      steps={m.meta?.steps ?? []}
      reply={m.content}
      ticket={m.meta?.ticket ?? null}
      streaming={false}
      goApprovals={goApprovals}
    />
  );
}

export function ChatView({ sessionId, setSessionId, onUsage, goApprovals }: Props) {
  const qc = useQueryClient();
  const [live, setLive] = useState<LiveState | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const sessionQ = useQuery({
    queryKey: ['session', sessionId],
    queryFn: () => getSession(sessionId!),
    enabled: !!sessionId,
  });

  const usageQ = useQuery({
    queryKey: ['usage', sessionId],
    queryFn: () => getUsage(sessionId!),
    enabled: !!sessionId,
  });

  const runtime: RuntimeKind = sessionQ.data?.agent_id ?? 'claude-code';

  // push usage to the top bar
  useEffect(() => {
    if (usageQ.data) onUsage(usageQ.data.usage);
  }, [usageQ.data, onUsage]);

  // create a session on first mount if none persisted
  useEffect(() => {
    if (!sessionId) {
      createSession('claude-code')
        .then((s) => setSessionId(s.id))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // autoscroll
  const messages = sessionQ.data?.messages ?? [];
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, live]);

  async function changeRuntime(kind: RuntimeKind) {
    if (kind === runtime || sending) return;
    const s = await createSession(kind);
    setLive(null);
    onUsage(null);
    setSessionId(s.id);
  }

  async function send(text: string) {
    const body = text.trim();
    if (!body || sending) return;
    let sid = sessionId;
    if (!sid) {
      const s = await createSession(runtime);
      sid = s.id;
      setSessionId(s.id);
    }
    setInput('');
    setSending(true);
    setLive({ userText: body, steps: [], reply: '', ticket: null, streaming: true });
    try {
      await streamMessage(sid, body, (ev) => {
        setLive((prev) => {
          if (!prev) return prev;
          switch (ev.type) {
            case 'token':
              return { ...prev, reply: prev.reply + ev.text };
            case 'think':
              return { ...prev, steps: [...prev.steps, { kind: 'think', text: ev.text }] };
            case 'hook':
              return {
                ...prev,
                steps: [...prev.steps, { kind: 'hook', tool: ev.tool, reason: ev.reason }],
              };
            case 'tool':
              return {
                ...prev,
                steps: [
                  ...prev.steps,
                  {
                    kind: 'tool',
                    tool: ev.tool,
                    args: ev.args,
                    status: ev.status,
                    trace: ev.trace,
                    ticket: ev.ticket,
                    request_id: ev.request_id,
                  },
                ],
              };
            case 'blocked':
              return {
                ...prev,
                steps: [...prev.steps, { kind: 'blocked', tool: ev.tool, reason: ev.reason }],
              };
            case 'final':
              return { ...prev, reply: ev.reply, ticket: ev.ticket };
            case 'error':
              return { ...prev, reply: `${prev.reply}\n⚠ ${ev.message}` };
            default:
              return prev;
          }
        });
        if (ev.type === 'usage') {
          onUsage({
            used: ev.used,
            budget: ev.budget,
            pct: ev.pct,
            messages: 0,
            compactions: ev.compactions,
          });
        }
      });
    } catch (e) {
      setLive((prev) => (prev ? { ...prev, reply: `${prev.reply}\n⚠ 连接失败` } : prev));
    } finally {
      // persist render: refetch session so message steps render consistently
      await qc.invalidateQueries({ queryKey: ['session', sid] });
      await qc.refetchQueries({ queryKey: ['session', sid] });
      await qc.invalidateQueries({ queryKey: ['usage', sid] });
      setLive(null);
      setSending(false);
    }
  }

  return (
    <div className="chat-wrap">
      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-msgs">
          {messages.map((m) => (
            <PersistedMessage key={m.id} m={m} goApprovals={goApprovals} />
          ))}
          {live ? (
            <>
              <div className="msg user">
                <div className="who">你</div>
                <div className="bubble">{live.userText}</div>
              </div>
              <AssistantBubble
                steps={live.steps}
                reply={live.reply}
                ticket={live.ticket}
                streaming={live.streaming}
                goApprovals={goApprovals}
              />
            </>
          ) : null}
          {messages.length === 0 && !live ? (
            <div className="empty">选择运行时并发起对话。每次工具调用都会展开七层安全决策链路。</div>
          ) : null}
        </div>
      </div>

      <div className="composer">
        <div className="composer-inner">
          <div className="spread" style={{ marginBottom: 10 }}>
            <div className="row">
              <span className="label">运行时</span>
              <select
                className="fld mono"
                style={{ width: 'auto' }}
                value={runtime}
                onChange={(e) => changeRuntime(e.target.value as RuntimeKind)}
                disabled={sending}
              >
                {RUNTIMES.map((r) => (
                  <option key={r} value={r}>
                    {RUNTIME_LABEL[r]}
                  </option>
                ))}
              </select>
            </div>
            <span className="muted mono" style={{ fontSize: 11 }}>
              {sessionQ.data ? 'model · deterministic-planner' : '初始化会话…'}
            </span>
          </div>

          <div className="chips">
            {CHIPS.map((c) => (
              <span key={c} className="chip" onClick={() => send(c)}>
                {c}
              </span>
            ))}
          </div>

          <div className="composer-row">
            <textarea
              className="fld"
              placeholder="向受控网关下达指令…（Enter 发送，Shift+Enter 换行）"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              disabled={sending}
            />
            <button className="btn primary" onClick={() => send(input)} disabled={sending || !input.trim()}>
              {sending ? '流式中…' : '发送'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
