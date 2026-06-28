// ===== 入口：启动 Hono + 静态托管 web/dist =====
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import './store/db.ts'; // 触发迁移
import { app } from './http/app.ts';
import { providerMode } from './llm/provider.ts';
import { WEB_DIST } from './util/paths.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// 静态 / SPA 回退（置于全部 API 路由之后）
app.get('*', (c) => {
  const pathname = decodeURIComponent(new URL(c.req.url).pathname);
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(WEB_DIST, rel));
  if (file.startsWith(WEB_DIST) && existsSync(file) && !file.endsWith(path.sep)) {
    return c.body(readFileSync(file) as unknown as ArrayBuffer, 200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    });
  }
  const index = path.join(WEB_DIST, 'index.html');
  if (existsSync(index)) return c.html(readFileSync(index, 'utf8'));
  return c.text(
    '前端尚未构建。开发：npm run dev（前端 http://localhost:5173）；生产：npm run build 后访问本端口。',
    200,
  );
});

const port = Number(process.env.PORT) || 8080;
serve({ fetch: app.fetch, port }, () => {
  const pm = providerMode();
  console.log('\n  产线 AI Agent 安全控制平面 (v3) 已启动');
  console.log(`  ▶  http://localhost:${port}\n`);
  console.log('  · Hono + 官方 MCP SDK + Anthropic SDK(流式) + Zod + SQLite');
  console.log('  · 自研运行时：claude-code / opencode / openclaw · 七层防御');
  console.log(`  · 模型：${pm.mode}（${pm.model}）— 唯一外部调用\n`);
});
