# 产线 AI Agent 安全控制平面 · Line Agent Safe (TypeScript)

把那张「产线 AI Agent 安全架构」从交互图变成**真正能跑的系统**：一个 Agent 控制平面——
你在聊天界面里和 Agent 对话，它对产线的**每一次工具调用都被七层纵深防御网关逐层评估**，
界面实时展示 Agent 运行时循环（思考 → 钩子 → MCP 调用 → 决策链路）；并提供
**技能管理**、**上下文管理**、**人工审批**、**审计/熔断**与**架构浏览**。

- **TypeScript** 开发，类型完整（`tsc --noEmit` 通过）。
- **运行时全部自研**：三个 Agent harness（claude-code / opencode / openclaw 规范）、
  进程内 MCP 服务器、策略引擎、身份、审计、沙箱治理——全在本进程内实现。
  **唯一的外部服务调用是大模型**，不依赖 OPA / Vault / Docker / 任何外部 MCP 服务。
- **零运行依赖、零构建**：Node ≥ 22.6 原生执行 `.ts`，`node server.ts` 即可，无需 `npm install`。

---

## 一键启动

需要 Node ≥ 22.6（已用 v24 验证，原生跑 TypeScript）。

```bash
cd skill_safe
node server.ts
# 打开 http://localhost:8080
```

- 默认是**确定性规划器**（无需 API Key，开箱即用），但走的是与真实模型**完全相同**的运行时循环。
- 接真实模型：设 `ANTHROPIC_API_KEY`（可选 `ANTHROPIC_MODEL`，默认 `claude-opus-4-8`）。这是唯一的外部调用。

可选开发校验：

```bash
npm install          # 仅 devDependencies：typescript + @types/node（仅类型检查用）
npm run typecheck    # tsc --noEmit
node scripts/selftest.ts   # 端到端自测（先 node server.ts 起在 8080）
```

---

## 自研 Agent 运行时（核心）

`src/runtimes/` 是「运行时自己开发」的核心。`base.ts` 实现标准工具调用循环：

```
模型(complete) → tool_use → Agent 侧权限 → PreToolUse 钩子 → 经 MCP 网关执行(七层) → tool_result → 回灌模型
```

三个运行时各按其规范解析配置、派生权限、注入系统提示与沙箱：

| 运行时 | 规范来源 | 权限模型 | 结果 |
|---|---|---|---|
| **claude-code** | `settings.json` permissions(allow/deny) + hooks + MCP | glob 规则匹配 + PreToolUse 钩子(ot-guard) | 可写（写入两步走 + 人工审批） |
| **opencode** | `opencode.json` permission + Agent 级覆盖 | 按工具类别 allow/ask/deny | 只读（line-readonly） |
| **openclaw** | `openclaw.json` 三道闸 + network:none | agent.tools ∩ sandbox.tools | 只读 + 容器断网 |

唯一对外网络调用在 `src/llm/provider.ts`：真实路径用 `fetch` 调 Anthropic Messages API（工具调用），
无 SDK；回退路径是进程内确定性规划器，产出相同的 `tool_use`/`text` 内容块，保证开箱即用。

## 七层纵深防御（完全解耦）

| 层 | 模块 | 职责 |
|---|---|---|
| L1 区域/管道 | `src/layers/l1-zoning.ts` | default-deny 管道；红线（Agent→OT、任何→SIS）拒绝并告警 |
| L2 身份 | `src/layers/l2-identity.ts` | 每运行时独立服务身份 + 短时 HMAC 令牌；审批令牌签发/校验 |
| L3 沙箱 | `src/layers/l3-sandbox.ts` | 非 root / 只读 fs / 丢能力 / 断网 画像与体检 |
| L4 工具治理 | `src/layers/l4-tools.ts` | 只导出少数安全工具；急停/物理控制根本未导出 |
| L5 人在回路 | `src/layers/l5-hitl.ts` | 写入挂工单；配方双人；带外审批令牌 |
| L6 策略/护栏 | `src/layers/l6-policy.ts`、`l6-clamp.ts` | 内置规则引擎(≈Rego)逐次评估；服务端硬限幅 |
| L7 审计/熔断 | `src/layers/l7-audit.ts` | 追加写 + 哈希链(WORM)；速率/拒绝熔断；全局软急停 |

- **MCP 中介网关**：`src/mcp/server.ts`（JSON-RPC 2.0：initialize/tools/list/tools/call）+
  `src/mcp/line-gateway.ts`（把网关 PEP 注册为 MCP 工具）。产线侧唯一入口。
- **网关 PEP**：`src/gateway.ts` 每次调用产出可视化决策链路 trace。

## 目录

```
server.ts                 HTTP 服务（零依赖路由 + 静态 + 全部 API）
tsconfig.json             严格类型（erasableSyntaxOnly，兼容 Node 原生执行）
config/                   分层配置 + 三规范 Agent 配置样本
src/types.ts              共享类型（含对齐 Anthropic 的 LLM 消息类型）
src/layers/               七层各一个模块
src/gateway.ts            网关 PEP
src/mcp/                  进程内 MCP 服务器 + line_gateway 实例
src/llm/provider.ts       大模型提供方（唯一外部调用）+ 确定性回退
src/runtimes/             自研运行时：base 循环 + 三规范适配器 + 权限 + 钩子
src/context/              上下文管理（展示消息 + LLM 转录 + 自动压缩）
src/skills/               技能管理（SKILL.md frontmatter + 工具治理）
src/tools/                模拟 OT 现场（只读副本 + 受控写区 PLC）
public/                   前端（聊天/技能/上下文/审批/审计/运行时/架构）
scripts/selftest.ts       端到端自测
```

> 参考实现，用于演示与验证架构。真实落地需把模拟 OT 替换为经 DMZ 网关的真实 OPC UA/Modbus 读写、
> 接入真实排程与功能安全评审，并经 OT 安全评审。
