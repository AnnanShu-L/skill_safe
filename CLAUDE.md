# CLAUDE.md

产线 AI Agent 安全控制平面（Line Agent Safe）。npm workspaces 单仓多包：`shared/` `server/` `web/`。
唯一外部调用是大模型；其余（七层网关、MCP、策略、身份、审计、SQLite）全部进程内自研。

## 命令

```bash
npm install            # 安装全部 workspace 依赖（纯 JS，无原生编译）
npm run dev            # 后端 :8080 (tsx watch) + 前端 :5173 (vite)，自动代理 /api、/events
npm run build          # vite -> web/dist；tsup -> server/dist
npm start              # node server/dist/index.js（静态托管 web/dist）
npm run typecheck      # 三包 tsc --noEmit
npm run lint           # biome check .   （修复：npm run lint:fix）
npm test               # vitest run（server/test/*.test.ts）
```

接真实模型：设 `ANTHROPIC_API_KEY`（可选 `ANTHROPIC_MODEL`，默认 `claude-opus-4-8`）。
不设则走进程内确定性规划器，跑相同的流式循环。

## 构建 / 运行环境

- **Node 版本**：需 **≥ 23.4（推荐 24）**。持久化用 Node 内置 `node:sqlite`，它在 23.4 起默认可用；
  在 22.5–23.3 上必须加 `--experimental-sqlite`（如 `NODE_OPTIONS=--experimental-sqlite npm test`）。
  CI 固定用 Node 24（见 `.github/workflows/ci.yml`），并在 Test 步带该 flag 以兼容低版本。
- **无需 Python / 原生编译**：刻意不依赖 better-sqlite3（它需 node-gyp + Python，且 Node 24 无预编译包）。
- **若确需 Python 工具或原生模块构建**：用虚拟环境，不要污染全局——
  `python -m venv .venv && source .venv/bin/activate`（Windows：`.venv\Scripts\activate`），在其中安装/构建。
  本项目运行时不需要它。

## 架构要点

- `server/src/layers/l1..l7.ts` —— 七层各一模块；`server/src/gateway.ts` 为 PEP，逐层评估并产出 trace。
- `server/src/mcp/line-gateway.ts` —— 官方 `@modelcontextprotocol/sdk`：`registerTool` + 进程内
  `InMemoryTransport` 客户端；鉴权经请求 `_meta`，七层 trace 经结果 `_meta`。
- `server/src/runtimes/base.ts` —— 自研 Agent harness（流式 async generator）：
  模型 → tool_use → Agent 权限 → PreToolUse 钩子 → MCP 调网关 → tool_result → 回灌。
  `index.ts` 解析 claude-code / opencode / openclaw 三规范配置构造运行时。
- `server/src/llm/provider.ts` —— `@anthropic-ai/sdk` `messages.stream()` + 确定性回退（同一生成器签名）。
- `server/src/store/db.ts` —— **唯一与 SQLite 驱动耦合的文件**；经 `createRequire('node:sqlite')`
  加载以避免打包器/测试器静态重写。换驱动只改此文件。
- `shared/src/` —— 跨端 Zod schema + 类型；工具入参 schema 同时生成 MCP 与 Anthropic 的 JSON Schema（单一真源）。
- `web/src/` —— Vite + React + TanStack Query；`views/*View.tsx` 七视图，`components/{Trace,LoopSteps}.tsx`
  复用于流式与持久化消息渲染。

## 约定

- UI 文案与代码注释用中文。
- 改了依赖务必重跑 `npm install` 并提交 `package-lock.json`；vite 已用 `overrides` 锁到 5.4.11
  （vitest 拉 vite5 / web 用 vite5，避免与 vite6 冲突），不要让它漂回 6。
- `shared/` 是「源码包」（`exports` 指向 `./src/index.ts`），由 tsup/vite 打包，无单独构建步骤。
- 提交前过一遍 `npm run typecheck && npm run lint && npm test && npm run build`。
- 架构红线不可破：Agent→OT / 任何→SIS 拒绝；急停/物理控制/写 SIS 等能力**根本不在 MCP 接口中导出**。
