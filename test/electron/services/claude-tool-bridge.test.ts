import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createClaudeSdkTools, type ClaudeAgentSdk } from '@electron/services/agent-adapters/claude-tool-bridge';
import type { AgentToolDefinition } from '@electron/contracts/agent-tools';

function createFakeSdk(): ClaudeAgentSdk {
  return {
    tool: (
      name: string,
      description: string,
      inputSchema: unknown,
      handler: (args: unknown, extra: unknown) => Promise<unknown>,
    ) => ({ name, description, inputSchema, handler }),
  } as unknown as ClaudeAgentSdk;
}

describe('createClaudeSdkTools', () => {
  it('forwards the active turn AbortSignal to tool execution and resolves cancelled on abort', async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const definition: AgentToolDefinition = {
      name: 'browser_evaluate',
      description: 'Eval',
      inputSchema: { source: z.string() },
      riskLevel: 'write',
      execute: vi.fn((_input, context) => {
        capturedSignal = context?.signal;
        return new Promise<never>(() => {});
      }),
    };

    const [tool] = createClaudeSdkTools(
      createFakeSdk(),
      [definition],
      () => definition,
      () => controller.signal,
    ) as unknown as Array<{ handler: (input: unknown, extra?: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }>;

    const pending = tool.handler({ source: '1+1' });
    setTimeout(() => controller.abort(), 10);
    const result = await pending;

    expect(capturedSignal).toBe(controller.signal);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('cancelled');
  });
});
