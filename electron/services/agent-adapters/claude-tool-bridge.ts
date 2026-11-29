import type { AgentToolDefinition } from '../../contracts/agent-tools';
import { AgentToolRunner } from '../agent-tools/runner';

export type ClaudeAgentSdk = typeof import('@anthropic-ai/claude-agent-sdk');

export interface ClaudeToolBridgeOptions {
  resolveDefinition?: (name: string) => AgentToolDefinition | undefined;
  resolveSignal?: () => AbortSignal | undefined;
  runner?: AgentToolRunner;
}

export function createClaudeSdkTools(
  sdk: ClaudeAgentSdk,
  definitions: AgentToolDefinition[],
  resolveDefinitionOrOptions?: ((name: string) => AgentToolDefinition | undefined) | ClaudeToolBridgeOptions,
  resolveSignal?: () => AbortSignal | undefined,
) {
  const options: ClaudeToolBridgeOptions = typeof resolveDefinitionOrOptions === 'function'
    ? { resolveDefinition: resolveDefinitionOrOptions, resolveSignal }
    : (resolveDefinitionOrOptions ?? {});
  const runner = options.runner ?? new AgentToolRunner();

  return definitions.map((definition) => {
    const extras = {
      annotations: { readOnlyHint: definition.riskLevel === 'read' },
      ...(definition.alwaysLoad !== undefined ? { alwaysLoad: definition.alwaysLoad } : {}),
      ...(definition.searchHint ? { searchHint: definition.searchHint } : {}),
    };
    return sdk.tool(
      definition.name,
      definition.description,
      definition.inputSchema,
      async (input, extra) => {
        const activeDefinition = options.resolveDefinition
          ? options.resolveDefinition(definition.name)
          : definition;
        if (!activeDefinition) {
          throw new Error(`Claude tool ${definition.name} has no active Agent turn`);
        }
        const signal = combineSignals(options.resolveSignal?.(), extractExtraSignal(extra));
        return runner.execute(activeDefinition, input, signal);
      },
      extras,
    );
  });
}

function extractExtraSignal(extra: unknown): AbortSignal | undefined {
  if (!extra || typeof extra !== 'object') return undefined;
  const candidate = (extra as { signal?: unknown }).signal;
  return candidate instanceof AbortSignal ? candidate : undefined;
}

function combineSignals(primary?: AbortSignal, secondary?: AbortSignal): AbortSignal | undefined {
  if (!primary) return secondary;
  if (!secondary || primary === secondary) return primary;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([primary, secondary]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (primary.aborted || secondary.aborted) {
    controller.abort();
    return controller.signal;
  }
  primary.addEventListener('abort', abort, { once: true });
  secondary.addEventListener('abort', abort, { once: true });
  return controller.signal;
}
