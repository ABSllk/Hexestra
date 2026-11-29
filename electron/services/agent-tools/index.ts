import type { AgentToolExecutionContext } from '../../contracts/agent-tools';
import type { AgentToolContext } from './context';
import { isTaskGuardedTool } from '../agent-tool-policy';
import { createArtifactAgentTools } from './artifact-tools';
import { createBrowserAgentTools } from './browser-tools';
import { createProjectAgentTools } from './project-tools';
import { createShellAgentTools } from './shell-tools';
import { createTrafficAgentTools } from './traffic-tools';
import { createProxyAgentTools } from './proxy-tools';
import { applyHexestraToolMetadata } from './tool-metadata';

export function createHexestraAgentTools(context: AgentToolContext) {
  const tools = applyHexestraToolMetadata([
    ...createArtifactAgentTools(context),
    ...createBrowserAgentTools(context),
    ...createShellAgentTools(context),
    ...createTrafficAgentTools(context),
    ...createProxyAgentTools(context),
    ...createProjectAgentTools(context),
  ]);
  if (!context.taskGuard) return tools;
  return tools.map((tool) => {
    const executionTool = isTaskGuardedTool(tool.name, tool.riskLevel);
    if (!executionTool) return tool;
    return {
      ...tool,
      execute: async (input: unknown, executionContext?: AgentToolExecutionContext) => {
        await context.taskGuard?.(tool.name);
        return tool.execute(input, executionContext);
      },
    };
  });
}

export { createAgentTool } from './contract';
export { AgentToolRunner, DEFAULT_MAX_TOOL_OUTPUT_CHARS, DEFAULT_TOOL_TIMEOUT_MS } from './runner';
export type { AgentToolDefinition, AgentToolResult, AgentToolContent, AgentToolMetadata, AgentToolGroup } from './contract';
