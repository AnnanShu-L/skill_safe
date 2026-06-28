// LLM 消息类型（与 Anthropic Messages API 内容块兼容）
export interface TextBlock {
  type: 'text';
  text: string;
}
export interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, any>;
}
export interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}
export type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock;

export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}
export interface LLMTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}
export interface LLMRequest {
  system: string;
  messages: LLMMessage[];
  tools: LLMTool[];
  maxTokens?: number;
}
export interface LLMResult {
  content: ContentBlock[];
  stop_reason: string;
  model: string;
}
export interface TextChunk {
  type: 'text';
  text: string;
}
