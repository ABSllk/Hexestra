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
      extras?: unknown,
    ) => ({ name, description, inputSchema, handler, extras }),
  } as unknown as ClaudeAgentSdk;
}

describe('createClaudeSdkTools', () => {
  it('forwards the active turn AbortSignal and deferred loading metadata to SDK tool registration', async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const definition: AgentToolDefinition = {
      name: 'browser_evaluate',
      description: 'Eval',
      inputSchema: { source: z.string() },
      riskLevel: 'write',
      alwaysLoad: false,
      searchHint: 'evaluate javascript in browser page',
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
    ) as unknown as Array<{
      extras?: { alwaysLoad?: boolean; searchHint?: string; annotations?: { readOnlyHint?: boolean } };
      handler: (input: unknown, extra?: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
    }>;

    expect(tool.extras).toEqual({
      annotations: { readOnlyHint: false },
      alwaysLoad: false,
      searchHint: 'evaluate javascript in browser page',
    });

    const pending = tool.handler({ source: '1+1' });
    setTimeout(() => controller.abort(), 10);
    const result = await pending;

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(true);
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('cancelled');
  });
});
