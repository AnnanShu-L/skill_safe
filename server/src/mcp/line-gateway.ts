import { type GatewayResult, TOOL_CATALOG, type ToolName, toolInputShapes } from '@las/shared';
// ===== line_gateway · 官方 MCP SDK 服务器 =====
// 用 @modelcontextprotocol/sdk 把网关 PEP 的安全工具注册为 MCP 工具。
// 进程内通过 InMemoryTransport 与 Client 链接（真协议、零外部服务）。
// 鉴权上下文（agent 身份 + 短时令牌）经请求 _meta 传入；七层 trace 经结果 _meta 返回。
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { handleToolCall } from '../gateway.ts';
import type { AuthContext } from '../types.ts';

function pack(res: GatewayResult): CallToolResult {
  const text = JSON.stringify({
    status: res.status,
    result: res.result,
    reason: res.reason,
    ticket: res.ticket,
    required_approvers: res.required_approvers,
    clamp: res.clamp,
    readback: res.readback,
  });
  return { content: [{ type: 'text', text }], isError: res.status === 'rejected', _meta: { gateway: res } };
}

export const lineGatewayServer = new McpServer({ name: 'line_gateway', version: '3.0.0' });

for (const name of Object.keys(TOOL_CATALOG) as ToolName[]) {
  lineGatewayServer.registerTool(
    name,
    { description: TOOL_CATALOG[name].desc, inputSchema: toolInputShapes[name] },
    async (args: Record<string, any>, extra: any): Promise<CallToolResult> => {
      const meta = extra?._meta as { agent?: AuthContext['agent']; token?: string; requestId?: string } | undefined;
      if (!meta?.agent || !meta?.token) {
        return { content: [{ type: 'text', text: '缺少鉴权上下文（_meta.agent/token）' }], isError: true };
      }
      const res = handleToolCall({
        agent: meta.agent,
        token: meta.token,
        tool: name,
        args: args as Record<string, any>,
        requestId: meta.requestId,
      });
      return pack(res);
    },
  );
}

// 进程内 MCP 客户端（运行时用它调用网关工具）。单例：鉴权按调用经 _meta 传递。
let clientPromise: Promise<Client> | null = null;
async function connectClient(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'line-agent-runtime', version: '3.0.0' });
  await Promise.all([lineGatewayServer.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}
export function gatewayClient(): Promise<Client> {
  if (!clientPromise) clientPromise = connectClient();
  return clientPromise;
}

// 经 MCP 协议调用工具，返回 { gateway, text, isError }
export async function callGatewayTool(
  name: string,
  args: Record<string, any>,
  ctx: AuthContext,
): Promise<{ gateway?: GatewayResult; text: string; isError: boolean }> {
  const client = await gatewayClient();
  const res = (await client.callTool({
    name,
    arguments: args,
    _meta: { agent: ctx.agent, token: ctx.token, requestId: ctx.requestId },
  })) as CallToolResult;
  const text = res.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
  return { gateway: res._meta?.gateway as GatewayResult | undefined, text, isError: !!res.isError };
}

export async function listGatewayTools() {
  const client = await gatewayClient();
  return (await client.listTools()).tools;
}
