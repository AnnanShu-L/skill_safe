# 产线 AI Agent 安全控制平面 · Line Agent Safe (v3)

把「产线 AI Agent 安全架构」从交互图变成**生产级、可构建、类型端到端**的系统：一个 Agent 控制平面——
你在聊天界面里和 Agent 对话（**流式**），它对产线的**每一次工具调用都被七层纵深防御网关逐层评估**，
界面实时展示运行时循环（思考 → 钩子 → MCP 调用 → 决策链路）；并提供
**技能管理 / 上下文管理 / 人工审批 / 审计·熔断 / 运行时与策略 / 架构浏览**。

## 先进架构

- **TypeScript 单仓多包**（npm workspaces）：`shared/` `server/` `web/`，类型经 `@las/shared` 跨端共享。
- **真构建**：后端 `tsup`(esbuild) → `server/dist`；前端 `vite build` → `web/dist`；`tsc --noEmit` 类型门禁；`biome` lint/format；`vitest` 测试。
- **成熟库**：
  - HTTP：**Hono** + `@hono/node-server` + `@hono/zod-validator`
  - MCP：**官方 `@modelcontextprotocol/sdk`**（`McpServer.registerTool`，进程内 `InMemoryTransport` + `Client`）
  - LLM：**`@anthropic-ai/sdk`** `messages.stream()`（工具调用 + SSE 流式）
  - 校验：**Zod**（工具入参/接口体/配置），并由 Zod 生成 JSON Schema 同时喂 MCP 与 Anthropic（单一真源）
  - 持久化：**SQLite**（Node 内置 `node:sqlite`，零原生编译）——审计哈希链、工单、会话、OT 状态入库
  - 前端：**Vite + React + TS** + TanStack Query
- **唯一外部调用是大模型**：无 OPA/Vault/Docker/外部 MCP 等服务依赖。无 `ANTHROPIC_API_KEY` 时走进程内确定性规划器，跑**相同**的流式循环。

## 运行

需要 **Node ≥ 22.5**（内置 `node:sqlite`；已用 v24 验证）。

```bash
npm install            # 安装全部 workspace 依赖（纯 JS，无原生编译）

# 开发（推荐）：后端 :8080 + 前端 :5173（自动代理 /api、/events）
npm run dev
# 打开 http://localhost:5173

# 生产：构建并由后端静态托管前端
npm run build
npm start              # http://localhost:8080
```

接真实模型：设 `ANTHROPIC_API_KEY`（可选 `ANTHROPIC_MODEL`，默认 `claude-opus-4-8`）。

质量门禁：

```bash
npm run typecheck      # 三包 tsc --noEmit
npm run lint           # biome
npm test               # vitest（22 项：七层 / 网关 / 运行时流式循环）
```

## 自研 Agent 运行时（核心）

`server/src/runtimes/base.ts` 是自研 harness 的核心，标准工具调用循环（**流式**）：

```
模型(stream) → tool_use → Agent 侧权限 → PreToolUse 钩子 → 经官方 MCP 客户端调用网关(七层) → tool_result → 回灌模型
```

支持并行工具调用。三个运行时各按其规范解析配置：

| 运行时 | 规范来源 | 结果 |
|---|---|---|
| **claude-code** | `settings.json` permissions(allow/deny) + hooks + MCP 命名 | 可写（两步 + 双人审批 + ot-guard 钩子） |
| **opencode** | `opencode.json` permission + Agent 级覆盖 | 只读（line-readonly） |
| **openclaw** | `openclaw.json` 三道闸 ∩ + network:none | 只读 + 容器断网 |

## 七层纵深防御（完全解耦）

`server/src/layers/l1..l7.ts` 各一个模块；`server/src/gateway.ts` 为 PEP，每次调用产出可视化决策链路 trace。
L1 区域/管道（红线：Agent→OT、任何→SIS 拒绝）· L2 身份（短时令牌）· L3 沙箱 · L4 工具治理 + Zod 入参校验
（急停/物理控制根本未导出）· L5 人在回路（双人审批）· L6 策略引擎 + 硬限幅 · L7 审计哈希链 + 熔断 + 软急停。

## 目录

```
shared/src/      跨端 Zod schema + 类型（tools/domain/api/events/config）
server/src/
  layers/        七层
  gateway.ts     网关 PEP（七层编排 + trace）
  mcp/           官方 MCP SDK：line_gateway server + 进程内 client
  llm/           Anthropic SDK 流式 + 确定性回退
  runtimes/      自研运行时：base 流式循环 + 三规范适配 + 权限 + 钩子
  context/       上下文管理（SQLite，会话/消息/LLM 转录/自动压缩）
  store/db.ts    SQLite 驱动（唯一驱动耦合点）+ 迁移
  http/app.ts    Hono 路由 + SSE
  service/chat.ts 聊天服务（驱动流式循环 + 持久化）
  index.ts       入口（静态托管 web/dist）
  test/          vitest 单测 + 集成
web/src/         Vite + React + TS 前端（7 视图，流式聊天 + 七层 trace）
config/          zones / safety_limits / policy + 三规范 Agent 配置
skills/          技能库（SKILL.md）
```

> 参考实现。真实落地需把模拟 OT 替换为经 DMZ 网关的真实 OPC UA/Modbus 读写、接入真实排程与功能安全评审。
