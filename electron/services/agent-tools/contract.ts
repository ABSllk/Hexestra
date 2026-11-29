import { z } from 'zod';
import { isReadOnlyHexestraTool } from '../agent-tool-policy';
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolMetadata,
  AgentToolResult,
  AgentToolRiskLevel,
} from '../../contracts/agent-tools';

export type {
  AgentToolContent,
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolGroup,
  AgentToolMetadata,
  AgentToolResult,
  AgentToolRiskLevel,
} from '../../contracts/agent-tools';

export function createAgentTool<TShape extends z.ZodRawShape>(
  name: string,
  description: string,
  inputSchema: TShape,
  execute: (input: z.infer<z.ZodObject<TShape>>, context?: AgentToolExecutionContext) => Promise<AgentToolResult> | AgentToolResult,
  riskLevel: AgentToolRiskLevel = isReadOnlyHexestraTool(name) ? 'read' : 'write',
  metadata?: AgentToolMetadata,
): AgentToolDefinition {
  return {
    name,
    description,
    inputSchema,
    riskLevel,
    ...(metadata ?? {}),
    execute: (input, context) => execute(input as z.infer<z.ZodObject<TShape>>, context),
  };
}
