import type { AgentToolDefinition, AgentToolResult } from '../../contracts/agent-tools';

export type ClaudeAgentSdk = typeof import('@anthropic-ai/claude-agent-sdk');

export function createClaudeSdkTools(
  sdk: ClaudeAgentSdk,
  definitions: AgentToolDefinition[],
  resolveDefinition?: (name: string) => AgentToolDefinition | undefined,
  resolveSignal?: () => AbortSignal | undefined,
) {
  return definitions.map((definition) => sdk.tool(
    definition.name,
    definition.description,
    definition.inputSchema,
    async (input, extra) => {
      const activeDefinition = resolveDefinition
        ? resolveDefinition(definition.name)
        : definition;
      if (!activeDefinition) {
        throw new Error(`Claude tool ${definition.name} has no active Agent turn`);
      }
      const signal = combineSignals(resolveSignal?.(), extractExtraSignal(extra));
      return executeToolWithSignal(activeDefinition, input, signal);
    },
  ));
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

async function executeToolWithSignal(
  definition: AgentToolDefinition,
  input: unknown,
  signal?: AbortSignal,
): Promise<AgentToolResult> {
  if (signal?.aborted) {
    return { content: [{ type: 'text', text: `Tool ${definition.name} was cancelled` }], isError: true };
  }
  const execution = Promise.resolve(definition.execute(input, signal ? { signal } : undefined));
  if (!signal) return execution;
  return new Promise<AgentToolResult>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      void execution.catch(() => {});
      resolve({ content: [{ type: 'text', text: `Tool ${definition.name} was cancelled` }], isError: true });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    execution.then(
      (result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}
