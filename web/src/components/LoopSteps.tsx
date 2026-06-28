import type { LoopStep } from '@las/shared';
import { Trace } from './Trace';
import { Badge, statusTone } from './ui';

function statusLabel(status?: string): string {
  switch (status) {
    case 'ok':
      return '成功';
    case 'committed':
      return '已下发';
    case 'pending_approval':
      return '待审批';
    case 'rejected':
      return '已拒绝';
    case 'verify_failed':
      return '读回失败';
    default:
      return status ?? '';
  }
}

function ToolStep({ step }: { step: LoopStep }) {
  return (
    <div className="step tool">
      <div className="step-head">
        <span className="ttl">🔧 MCP 调用 line_gateway.{step.tool}</span>
        <Badge tone={statusTone(step.status)}>{statusLabel(step.status)}</Badge>
        {step.ticket ? <Badge tone="warn">工单 {step.ticket}</Badge> : null}
      </div>
      {step.args ? <div className="args">{JSON.stringify(step.args)}</div> : null}
      {step.trace ? <Trace trace={step.trace} /> : null}
    </div>
  );
}

function Step({ step }: { step: LoopStep }) {
  switch (step.kind) {
    case 'think':
      return <div className="step think">🧠 思考 · {step.text}</div>;
    case 'hook':
      return (
        <div className="step hook">
          🪝 PreToolUse · {step.tool}
          {step.reason ? <span className="muted"> — {step.reason}</span> : null}
        </div>
      );
    case 'blocked':
      return (
        <div className="step blocked">
          ⛔ 阻断 · {step.tool}
          {step.reason ? ` — ${step.reason}` : ''}
        </div>
      );
    case 'tool':
      return <ToolStep step={step} />;
    default:
      return null; // token / final are rendered as bubble text, not steps
  }
}

export function LoopSteps({ steps }: { steps: LoopStep[] }) {
  const visible = steps.filter((s) => s.kind !== 'token' && s.kind !== 'final');
  if (visible.length === 0) return null;
  return (
    <div className="steps">
      {visible.map((s, i) => (
        <Step key={i} step={s} />
      ))}
    </div>
  );
}
