import { randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import http, { type Server } from 'http';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { AgentInteractionHandler } from '../../contracts/agent-runtime';
import type { AgentToolDefinition } from '../../contracts/agent-tools';
import { parseAskUserQuestionInput } from '../../agent-interaction-contract';
import { AgentToolRunner } from '../agent-tools/runner';

export class CodexToolBridge {
  private readonly token = randomBytes(32).toString('hex');
  private readonly runner = new AgentToolRunner();
  private server: Server | null = null;
  private sessions = new Map<string, { mcp: McpServer; transport: StreamableHTTPServerTransport }>();
  private definitions = new Map<string, AgentToolDefinition>();
  private interactions: AgentInteractionHandler | null = null;
  private signal: AbortSignal | null = null;
  private scheduleWakeup: ((delayMs: number, prompt: string) => string) | null = null;
  private port = 0;

  constructor(private readonly allowWsl: boolean) {}

  async start(definitions: AgentToolDefinition[]) {
    if (this.server) return;
    this.definitions = new Map(definitions.map((definition) => [definition.name, definition]));
    const directDefinitions = definitions.filter((definition) => definition.alwaysLoad !== false);
    const hasDeferredTools = directDefinitions.length < definitions.length;

    const invokeRegisteredTool = async (name: string, raw: unknown) => {
      const active = this.definitions.get(name);
      const signal = this.signal;
      if (!active || !this.interactions || !signal || signal.aborted) {
        return { content: [{ type: 'text' as const, text: 'No active Hexestra Agent turn' }], isError: true };
      }
      const input = z.object(active.inputSchema).parse(raw);
      const decision = await this.interactions.authorizeTool({
        toolName: active.name, riskLevel: active.riskLevel, input, toolUseId: randomUUID(), signal,
      });
      if (decision.behavior !== 'allow' || signal.aborted) {
        return { content: [{ type: 'text' as const, text: decision.message ?? 'Tool request denied' }], isError: true };
      }
      return this.runner.execute(active, decision.updatedInput ?? input, signal);
    };

    const createSession = async () => {
    const mcp = new McpServer({ name: 'hexestra', version: '0.8.1' });
    for (const definition of directDefinitions) {
      mcp.registerTool(definition.name, {
        description: definition.description,
        inputSchema: definition.inputSchema,
        annotations: { readOnlyHint: definition.riskLevel === 'read' },
      }, async (raw) => invokeRegisteredTool(definition.name, raw));
    }
    if (hasDeferredTools) {
      mcp.registerTool('hexestra_search_tools', {
        description: 'Search additional deferred Hexestra tools (proxy, shell files, burp, traffic, restrictions, reports, etc.) by keyword or group. Call before hexestra_call_tool to inspect schemas.',
        inputSchema: {
          query: z.string().max(200).optional().describe('Keyword matching tool name, group, or capability'),
          group: z.string().max(40).optional().describe('Optional group filter: browser, traffic, burp, shell, shell-files, proxy, records, tasks, assets, catalog'),
          limit: z.number().int().min(1).max(30).optional().describe('Max tools to return (default 10)'),
        },
        annotations: { readOnlyHint: true },
      }, async ({ query, group, limit = 10 }) => {
        const needle = (query ?? '').trim().toLowerCase();
        const terms = needle ? needle.split(/\s+/).filter(Boolean) : [];
        const matches = [...this.definitions.values()]
          .filter((definition) => definition.alwaysLoad === false)
          .filter((definition) => !group || definition.group === group)
          .filter((definition) => {
            if (terms.length === 0) return true;
            const haystack = `${definition.name} ${definition.group ?? ''} ${definition.searchHint ?? ''} ${definition.description}`.toLowerCase();
            return terms.every((term) => haystack.includes(term));
          })
          .slice(0, limit)
          .map((definition) => ({
            name: definition.name,
            group: definition.group,
            riskLevel: definition.riskLevel,
            description: definition.description,
            inputSchema: serializeToolSchema(definition.inputSchema),
          }));
        return { content: [{ type: 'text', text: JSON.stringify({ totalDeferred: [...this.definitions.values()].filter((d) => d.alwaysLoad === false).length, matches }) }] };
      });
      mcp.registerTool('hexestra_call_tool', {
        description: 'Invoke a deferred Hexestra tool discovered via hexestra_search_tools. Authorization and task gates validate the inner tool name and arguments.',
        inputSchema: {
          name: z.string().min(1).max(120).describe('Exact deferred Hexestra tool name'),
          arguments: z.record(z.string(), z.unknown()).optional().describe('Arguments matching the tool inputSchema'),
        },
      }, async ({ name, arguments: args }) => {
        const target = this.definitions.get(name);
        if (!target) {
          return { content: [{ type: 'text', text: `Unknown Hexestra tool: ${name}. Use hexestra_search_tools first.` }], isError: true };
        }
        return invokeRegisteredTool(name, args ?? {});
      });
    }
    mcp.registerTool('AskUserQuestion', {
      description: 'Ask the Hexestra operator a clarifying question and wait for their answer.',
      inputSchema: { questions: z.array(z.object({
        question: z.string(), header: z.string(), multiSelect: z.boolean(),
        options: z.array(z.object({ label: z.string(), description: z.string(), preview: z.string().optional() })),
      })) },
    }, async (raw) => {
      const signal = this.signal;
      if (!this.interactions || !signal || signal.aborted) return { content: [{ type: 'text', text: 'No active Hexestra Agent turn' }], isError: true };
      const questions = parseAskUserQuestionInput(raw);
      const answers = await this.interactions.requestAnswers({
        toolName: 'AskUserQuestion', input: raw, toolUseId: randomUUID(), signal, questions,
      });
      return { content: [{ type: 'text', text: JSON.stringify({ answers }) }] };
    });
    mcp.registerTool('ScheduleWakeup', {
      description: 'Schedule one Hexestra-managed follow-up turn in this Codex conversation. One-shot only, from 1 second to 24 hours.',
      inputSchema: { delaySeconds: z.number().int().min(1).max(86_400), prompt: z.string().trim().min(1).max(8_000) },
    }, async ({ delaySeconds, prompt }) => {
      if (!this.scheduleWakeup || !this.signal || this.signal.aborted || !this.interactions) {
        return { content: [{ type: 'text', text: 'No active Codex conversation for scheduling' }], isError: true };
      }
      const decision = await this.interactions.authorizeTool({ toolName: 'ScheduleWakeup', riskLevel: 'write',
        input: { delaySeconds, prompt }, toolUseId: randomUUID(), signal: this.signal });
      if (decision.behavior !== 'allow' || this.signal.aborted) {
        return { content: [{ type: 'text', text: decision.message ?? 'Schedule denied' }], isError: true };
      }
      const id = this.scheduleWakeup(delaySeconds * 1_000, prompt);
      return { content: [{ type: 'text', text: JSON.stringify({ id, dueAt: new Date(Date.now() + delaySeconds * 1_000).toISOString() }) }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, enableJsonResponse: true });
    await mcp.connect(transport);
    return { mcp, transport };
    };
    const server = http.createServer((req, res) => {
      if (req.url !== '/mcp') { res.writeHead(404).end(); return; }
      const supplied = String(req.headers.authorization ?? '').replace(/^Bearer /i, '');
      const left = Buffer.from(supplied);
      const right = Buffer.from(this.token);
      if (left.length !== right.length || !timingSafeEqual(left, right)) { res.writeHead(401).end(); return; }
      void (async () => {
        const sessionId = req.headers['mcp-session-id'];
        const existing = typeof sessionId === 'string' ? this.sessions.get(sessionId) : undefined;
        if (sessionId && !existing) { res.writeHead(404).end('Unknown MCP session'); return; }
        if (!existing && req.method !== 'POST') { res.writeHead(400).end('MCP initialization requires POST'); return; }
        const session = existing ?? await createSession();
        try {
          await session.transport.handleRequest(req, res);
          const initializedId = session.transport.sessionId;
          if (!existing && initializedId) this.sessions.set(initializedId, session);
          else if (!existing) await session.mcp.close();
          if (req.method === 'DELETE' && typeof sessionId === 'string') {
            this.sessions.delete(sessionId);
            await session.mcp.close();
          }
        } catch (error) {
          if (!existing) await session.mcp.close();
          throw error;
        }
      })().catch((error) => {
        console.error('[Codex MCP] request failed', error);
        if (!res.headersSent) res.writeHead(500).end(String(error));
      });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, this.allowWsl ? '0.0.0.0' : '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
    } catch (error) {
      throw error;
    }
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Hexestra MCP bridge has no TCP address');
    this.port = address.port;
    this.server = server;
  }

  bind(definitions: AgentToolDefinition[], interactions: AgentInteractionHandler, signal: AbortSignal,
    scheduleWakeup?: (delayMs: number, prompt: string) => string, projectPath?: string) {
    this.definitions = new Map(definitions.map((definition) => [definition.name, definition]));
    this.interactions = interactions;
    this.signal = signal;
    this.scheduleWakeup = scheduleWakeup ?? null;
    this.runner.setProjectPath(projectPath);
  }

  get bearerToken() { return this.token; }
  url(host = '127.0.0.1') { return `http://${host}:${this.port}/mcp`; }

  unbind() {
    this.signal = null;
    this.interactions = null;
    this.scheduleWakeup = null;
  }

  async close() {
    this.unbind();
    await Promise.all([...this.sessions.values()].map((session) => session.mcp.close()));
    this.sessions.clear();
    if (this.server) await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }
}

function serializeToolSchema(shape: z.ZodRawShape) {
  try {
    return z.toJSONSchema(z.object(shape));
  } catch {
    return { type: 'object', properties: Object.fromEntries(Object.keys(shape).map((key) => [key, {}])) };
  }
}
