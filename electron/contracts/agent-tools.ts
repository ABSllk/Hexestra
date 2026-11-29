import { z } from 'zod';

export type AgentToolRiskLevel = 'read' | 'write';

export type AgentToolGroup =
  | 'core'
  | 'tasks'
  | 'records'
  | 'assets'
  | 'browser'
  | 'traffic'
  | 'burp'
  | 'shell'
  | 'shell-files'
  | 'proxy'
  | 'catalog';

export interface AgentToolMetadata {
  group?: AgentToolGroup;
  alwaysLoad?: boolean;
  searchHint?: string;
  timeoutMs?: number;
  maxOutputChars?: number;
}

export type AgentToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface AgentToolResult extends Record<string, unknown> {
  content: AgentToolContent[];
  isError?: boolean;
}

export interface AgentToolExecutionContext {
  signal?: AbortSignal;
}

export interface AgentToolDefinition extends AgentToolMetadata {
  name: string;
  description: string;
  inputSchema: z.ZodRawShape;
  riskLevel: AgentToolRiskLevel;
  execute: (input: unknown, context?: AgentToolExecutionContext) => Promise<AgentToolResult> | AgentToolResult;
}
