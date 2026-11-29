import { z } from 'zod';
import { isReadOnlyHexestraTool } from '../agent-tool-policy';
import type {
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolResult,
  AgentToolRiskLevel,
} from '../../contracts/agent-tools';

export type {
  AgentToolContent,
  AgentToolDefinition,
  AgentToolExecutionContext,
  AgentToolResult,
  AgentToolRiskLevel,
} from '../../contracts/agent-tools';

export function createAgentTool<TShape extends z.ZodRawShape>(
  name: string,
  description: string,
  inputSchema: TShape,
  execute: (input: z.infer<z.ZodObject<TShape>>, context?: AgentToolExecutionContext) => Promise<AgentToolResult> | AgentToolResult,
  riskLevel: AgentToolRiskLevel = isReadOnlyHexestraTool(name) ? 'read' : 'write',
): AgentToolDefinition {
  return {
    name,
    description,
    inputSchema,
    riskLevel,
    execute: (input, context) => execute(input as z.infer<z.ZodObject<TShape>>, context),
  };
}
