import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AgentToolDefinition } from '@electron/contracts/agent-tools';

const getSessionPathMock = vi.hoisted(() => vi.fn());
vi.mock('@electron/services/session.service', () => ({
  sessionService: {
    getSessionPath: getSessionPathMock,
  },
}));

import {
  AgentToolRunner,
  artifactsDirectory,
  resolveArtifactFilePath,
} from '@electron/services/agent-tools/runner';
import { createArtifactAgentTools } from '@electron/services/agent-tools/artifact-tools';
import { applyHexestraToolMetadata } from '@electron/services/agent-tools/tool-metadata';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hexestra-runner-'));
  tempDirs.push(dir);
  return dir;
}

describe('AgentToolRunner', () => {
  it('spills oversized tool output to .hexestra/artifacts and returns head, tail, and artifact handle', async () => {
    const projectDir = createTempProject();
    const runner = new AgentToolRunner({ projectPath: projectDir, defaultMaxOutputChars: 1_500 });
    const lines = Array.from({ length: 120 }, (_, i) => `LINE-${String(i + 1).padStart(3, '0')}: ${'x'.repeat(30)}`);
    const fullText = lines.join('\n');

    const tool: AgentToolDefinition = {
      name: 'browser_read',
      description: 'Read page',
      inputSchema: {},
      riskLevel: 'read',
      execute: async () => ({ content: [{ type: 'text', text: fullText }] }),
    };

    const result = await runner.execute(tool, {});
    const returned = result.content[0].type === 'text' ? result.content[0].text : '';
    expect(result.isError).not.toBe(true);
    expect(returned.length).toBeLessThan(fullText.length);
    expect(returned).toContain('LINE-001');
    expect(returned).toContain('LINE-120');
    expect(returned).toContain('artifact_read');

    const match = returned.match(/artifact "(tool-browser_read-[a-f0-9]+)"/);
    expect(match).toBeTruthy();
    const artifactPath = resolveArtifactFilePath(projectDir, match![1]);
    expect(fs.existsSync(artifactPath)).toBe(true);
    expect(fs.readFileSync(artifactPath, 'utf8')).toBe(fullText);
    expect(fs.readdirSync(artifactsDirectory(projectDir))).toHaveLength(1);

    const [entry] = runner.getTelemetry();
    expect(entry).toMatchObject({
      toolName: 'browser_read',
      spilled: true,
      rawChars: fullText.length,
      isError: false,
    });
  });

  it('triggers circuit breaker hint after consecutive failures on the same tool and target, and resets on success', async () => {
    const runner = new AgentToolRunner({ circuitBreakerThreshold: 2 });
    let shouldFail = true;
    const tool: AgentToolDefinition = {
      name: 'browser_evaluate',
      description: 'Eval',
      inputSchema: { url: z.string() },
      riskLevel: 'write',
      execute: async () => {
        if (shouldFail) throw new Error('Timed out evaluating script');
        return { content: [{ type: 'text', text: 'ok' }] };
      },
    };

    const first = await runner.execute(tool, { url: 'http://192.168.1.70/' });
    expect(first.isError).toBe(true);
    expect((first.content[0] as { text: string }).text).not.toContain('Circuit breaker');

    const second = await runner.execute(tool, { url: 'http://192.168.1.70/' });
    expect(second.isError).toBe(true);
    expect((second.content[0] as { text: string }).text).toContain('Circuit breaker: browser_evaluate failed 2 consecutive times on "http://192.168.1.70/"');

    shouldFail = false;
    const recovered = await runner.execute(tool, { url: 'http://192.168.1.70/' });
    expect(recovered.isError).not.toBe(true);

    shouldFail = true;
    const afterReset = await runner.execute(tool, { url: 'http://192.168.1.70/' });
    expect((afterReset.content[0] as { text: string }).text).not.toContain('Circuit breaker');
  });

  it('enforces tool timeout and passes AbortSignal to hanging tools', async () => {
    const runner = new AgentToolRunner();
    let aborted = false;
    const tool: AgentToolDefinition = {
      name: 'slow_tool',
      description: 'Slow',
      inputSchema: {},
      riskLevel: 'read',
      timeoutMs: 30,
      execute: (_input, context) => {
        context?.signal?.addEventListener('abort', () => { aborted = true; });
        return new Promise<never>(() => {});
      },
    };

    const result = await runner.execute(tool, {});
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain('timed out after 30ms');
    expect(aborted).toBe(true);
  });

  it('rejects path traversal in artifact IDs', () => {
    const projectDir = createTempProject();
    expect(() => resolveArtifactFilePath(projectDir, '../secrets')).toThrow('Invalid artifact identifier');
    expect(() => resolveArtifactFilePath(projectDir, 'a/b')).toThrow('Invalid artifact identifier');
  });
});

describe('applyHexestraToolMetadata', () => {
  it('marks core tools alwaysLoad and defers low-frequency tools with search hints', () => {
    const mockTools = ['task_focus', 'browser_evaluate', 'proxy_node_import', 'shell_file_upload', 'burp_send_intruder'].map((name) => ({
      name,
      description: name,
      inputSchema: {},
      riskLevel: 'write' as const,
      execute: vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })),
    }));
    const enriched = applyHexestraToolMetadata(mockTools);
    const byName = new Map(enriched.map((t) => [t.name, t]));

    expect(byName.get('task_focus')?.alwaysLoad).toBe(true);
    expect(byName.get('browser_evaluate')?.alwaysLoad).toBe(true);
    expect(byName.get('proxy_node_import')?.alwaysLoad).toBe(false);
    expect(byName.get('proxy_node_import')?.searchHint).toContain('proxy');
    expect(byName.get('shell_file_upload')?.alwaysLoad).toBe(false);
    expect(byName.get('shell_file_upload')?.group).toBe('shell-files');
    expect(byName.get('burp_send_intruder')?.alwaysLoad).toBe(false);
    expect(byName.get('burp_send_intruder')?.group).toBe('burp');
  });
});

describe('createArtifactAgentTools (artifact_read)', () => {
  it('reads line slices and supports regex and substring filtering', async () => {
    const projectDir = createTempProject();
    const artifactId = 'tool-sample-1234abcd';
    const filePath = resolveArtifactFilePath(projectDir, artifactId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      ['alpha line 1', 'beta token=SECRET_42', 'gamma [bracket', 'delta token=OTHER_99', 'epsilon end'].join('\n'),
      'utf8',
    );
    getSessionPathMock.mockReturnValue(projectDir);
    try {
      const [tool] = createArtifactAgentTools({
        sessionId: 'sess-1',
        sender: { send: vi.fn() } as never,
        permissionMode: 'default',
      });
      expect(tool.name).toBe('artifact_read');

      const sliced = await tool.execute({ artifactId, offsetLine: 2, limitLines: 2 });
      const slicedPayload = JSON.parse((sliced.content[0] as { text: string }).text);
      expect(slicedPayload.totalLines).toBe(5);
      expect(slicedPayload.returnedLines).toBe(2);
      expect(slicedPayload.truncated).toBe(true);
      expect(slicedPayload.content).toBe('2: beta token=SECRET_42\n3: gamma [bracket');

      const filtered = await tool.execute({ artifactId, pattern: 'token=\\w+' });
      const filteredPayload = JSON.parse((filtered.content[0] as { text: string }).text);
      expect(filteredPayload.returnedLines).toBe(2);
      expect(filteredPayload.content).toContain('SECRET_42');
      expect(filteredPayload.content).toContain('OTHER_99');

      // Invalid regex falls back to case-insensitive substring match
      const fallback = await tool.execute({ artifactId, pattern: '[BRACKET' });
      const fallbackPayload = JSON.parse((fallback.content[0] as { text: string }).text);
      expect(fallbackPayload.returnedLines).toBe(1);
      expect(fallbackPayload.content).toBe('3: gamma [bracket');

      await expect(tool.execute({ artifactId: 'tool-missing-0000' })).rejects.toThrow('not found');
    } finally {
      getSessionPathMock.mockReset();
    }
  });
});
