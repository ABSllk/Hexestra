// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CodexToolBridge } from '@electron/services/agent-adapters/codex-tool-bridge';
import type { AgentToolPermissionDecision } from '@electron/contracts/agent-runtime';
import type { AgentToolDefinition } from '@electron/contracts/agent-tools';

const bridges: CodexToolBridge[] = [];
afterEach(async () => { await Promise.all(bridges.splice(0).map((bridge) => bridge.close())); });

describe('Codex MCP bridge', () => {
  it('requires its bearer token and sends project tools through Hexestra authorization', async () => {
    const bridge = new CodexToolBridge(false);
    bridges.push(bridge);
    const execute = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'saved' }] }));
    await bridge.start([{ name: 'project_write', description: 'Write project data',
      inputSchema: { value: z.string() }, riskLevel: 'write', execute }]);

    const unauthorized = await fetch(bridge.url(), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) });
    expect(unauthorized.status).toBe(401);

    const authorizeTool = vi.fn(async (): Promise<AgentToolPermissionDecision> => ({ behavior: 'deny', message: 'approval required' }));
    bridge.bind([{ name: 'project_write', description: 'Write project data', inputSchema: { value: z.string() },
      riskLevel: 'write', execute }], { authorizeTool, requestAnswers: vi.fn() }, new AbortController().signal);
    const client = new Client({ name: 'test', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL(bridge.url()), { requestInit: {
      headers: { Authorization: `Bearer ${bridge.bearerToken}` },
    } });
    try {
      await client.connect(transport).catch((error) => { throw new Error(`${error.code}: ${error.message}`); });
      expect((await client.listTools()).tools.some((tool) => tool.name === 'project_write')).toBe(true);
      const childClient = new Client({ name: 'subagent', version: '1' });
      const childTransport = new StreamableHTTPClientTransport(new URL(bridge.url()), { requestInit: {
        headers: { Authorization: `Bearer ${bridge.bearerToken}` },
      } });
      try {
        await childClient.connect(childTransport);
        expect((await childClient.listTools()).tools.some((tool) => tool.name === 'project_write')).toBe(true);
      } finally { await childClient.close(); }
      const denied = await client.callTool({ name: 'project_write', arguments: { value: 'sample' } });
      expect(denied.isError).toBe(true);
      expect(authorizeTool).toHaveBeenCalledOnce();
      expect(execute).not.toHaveBeenCalled();
      authorizeTool.mockResolvedValueOnce({ behavior: 'allow', updatedInput: { value: 'approved' } });
      const allowed = await client.callTool({ name: 'project_write', arguments: { value: 'sample' } });
      expect(allowed.isError).not.toBe(true);
      expect(execute).toHaveBeenCalledWith({ value: 'approved' }, { signal: expect.any(AbortSignal) });

      const abortController = new AbortController();
      const hangingExecute = vi.fn(() => new Promise<never>(() => {}));
      authorizeTool.mockResolvedValueOnce({ behavior: 'allow' });
      bridge.bind([{
        name: 'project_write',
        description: 'Write project data',
        inputSchema: { value: z.string() },
        riskLevel: 'write',
        execute: hangingExecute,
      }], { authorizeTool, requestAnswers: vi.fn() }, abortController.signal);
      const pendingCall = client.callTool({ name: 'project_write', arguments: { value: 'hang' } });
      setTimeout(() => abortController.abort(), 15);
      const aborted = await pendingCall;
      expect(aborted.isError).toBe(true);

      const schedule = vi.fn(() => 'wake-1');
      authorizeTool.mockResolvedValueOnce({ behavior: 'allow' });
      bridge.bind([], { authorizeTool, requestAnswers: vi.fn() }, new AbortController().signal, schedule);
      const wake = await client.callTool({ name: 'ScheduleWakeup', arguments: { delaySeconds: 2, prompt: 'Continue' } });
      expect(wake.isError).not.toBe(true);
      expect(schedule).toHaveBeenCalledWith(2_000, 'Continue');
    } finally { await client.close(); }
  });

  it('withholds deferred tools behind hexestra_search_tools and unwraps inner tool authorization in hexestra_call_tool', async () => {
    const bridge = new CodexToolBridge(false);
    bridges.push(bridge);
    const coreExec = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'core-ok' }] }));
    const deferredExec = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'proxy-ok' }] }));
    const definitions: AgentToolDefinition[] = [
      {
        name: 'task_list',
        description: 'List tasks',
        inputSchema: {},
        riskLevel: 'read' as const,
        group: 'tasks' as const,
        alwaysLoad: true,
        execute: coreExec,
      },
      {
        name: 'proxy_chain_activate',
        description: 'Activate a mihomo egress proxy chain',
        inputSchema: { chainId: z.string() },
        riskLevel: 'write' as const,
        group: 'proxy' as const,
        alwaysLoad: false,
        searchHint: 'mihomo egress proxy chain activate',
        execute: deferredExec,
      },
    ];
    await bridge.start(definitions);
    const authorizeTool = vi.fn(async (): Promise<AgentToolPermissionDecision> => ({ behavior: 'deny', message: 'proxy write requires approval' }));
    bridge.bind(definitions, { authorizeTool, requestAnswers: vi.fn() }, new AbortController().signal);

    const client = new Client({ name: 'test-deferred', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL(bridge.url()), {
      requestInit: { headers: { Authorization: `Bearer ${bridge.bearerToken}` } },
    });
    try {
      await client.connect(transport);
      const toolNames = (await client.listTools()).tools.map((tool) => tool.name);
      expect(toolNames).toContain('task_list');
      expect(toolNames).toContain('hexestra_search_tools');
      expect(toolNames).toContain('hexestra_call_tool');
      expect(toolNames).not.toContain('proxy_chain_activate');

      const searchResult = await client.callTool({ name: 'hexestra_search_tools', arguments: { query: 'mihomo' } });
      const searchText = (searchResult.content as Array<{ text: string }>)[0].text;
      expect(searchText).toContain('proxy_chain_activate');

      // Denied: inner tool name and write riskLevel must be checked by authorizeTool.
      const denied = await client.callTool({
        name: 'hexestra_call_tool',
        arguments: { name: 'proxy_chain_activate', arguments: { chainId: 'chain-1' } },
      });
      expect(denied.isError).toBe(true);
      expect(authorizeTool).toHaveBeenCalledWith(expect.objectContaining({
        toolName: 'proxy_chain_activate',
        riskLevel: 'write',
        input: { chainId: 'chain-1' },
      }));
      expect(deferredExec).not.toHaveBeenCalled();

      // Allowed: executes inner tool cleanly.
      authorizeTool.mockResolvedValueOnce({ behavior: 'allow' });
      const allowed = await client.callTool({
        name: 'hexestra_call_tool',
        arguments: { name: 'proxy_chain_activate', arguments: { chainId: 'chain-1' } },
      });
      expect(allowed.isError).not.toBe(true);
      expect(deferredExec).toHaveBeenCalledOnce();
    } finally {
      await client.close();
    }
  });
});
