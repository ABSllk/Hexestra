import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AgentToolDefinition, AgentToolResult } from '../../contracts/agent-tools';
import { projectDataPath } from '../project-registry';

export const DEFAULT_TOOL_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 12_000;
const SPILL_HEAD_CHARS = 8_000;
const SPILL_TAIL_CHARS = 3_000;
const CIRCUIT_BREAKER_THRESHOLD = 2;
const MAX_TELEMETRY_ENTRIES = 200;
const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export interface ToolExecutionTelemetry {
  toolName: string;
  durationMs: number;
  rawChars: number;
  returnedChars: number;
  spilled: boolean;
  artifactId?: string;
  isError: boolean;
  consecutiveFailures: number;
}

export interface ToolRunnerOptions {
  projectPath?: string;
  defaultMaxOutputChars?: number;
  defaultTimeoutMs?: number;
  circuitBreakerThreshold?: number;
}

export function artifactsDirectory(projectPath: string) {
  return path.join(projectDataPath(projectPath), 'artifacts');
}

export function resolveArtifactFilePath(projectPath: string, artifactId: string) {
  if (!ARTIFACT_ID_PATTERN.test(artifactId)) {
    throw new Error('Invalid artifact identifier');
  }
  const dir = artifactsDirectory(projectPath);
  const target = path.resolve(dir, `${artifactId}.txt`);
  if (!target.startsWith(`${path.resolve(dir)}${path.sep}`)) {
    throw new Error('Artifact path escaped project directory');
  }
  return target;
}

export class AgentToolRunner {
  private readonly consecutiveFailures = new Map<string, number>();
  private readonly telemetry: ToolExecutionTelemetry[] = [];
  private readonly defaultMaxOutputChars: number;
  private readonly defaultTimeoutMs: number;
  private readonly circuitBreakerThreshold: number;
  private projectPath?: string;

  constructor(options: ToolRunnerOptions = {}) {
    this.projectPath = options.projectPath;
    this.defaultMaxOutputChars = options.defaultMaxOutputChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    this.circuitBreakerThreshold = options.circuitBreakerThreshold ?? CIRCUIT_BREAKER_THRESHOLD;
  }

  setProjectPath(projectPath?: string) {
    this.projectPath = projectPath;
  }

  resetCircuitBreakers() {
    this.consecutiveFailures.clear();
  }

  getTelemetry(): readonly ToolExecutionTelemetry[] {
    return this.telemetry;
  }

  async execute(
    definition: AgentToolDefinition,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<AgentToolResult> {
    const startedAt = Date.now();
    const targetKey = extractTargetKey(input);
    const breakerKey = `${definition.name}::${targetKey}`;
    const timeoutMs = definition.timeoutMs ?? this.defaultTimeoutMs;
    const maxOutputChars = definition.maxOutputChars ?? this.defaultMaxOutputChars;

    if (signal?.aborted) {
      return { content: [{ type: 'text', text: `Tool ${definition.name} was cancelled` }], isError: true };
    }

    const combined = createScopedAbortController(signal, timeoutMs);
    try {
      const result = await runWithSignalRace(
        definition,
        input,
        combined.controller.signal,
        () => combined.timedOut,
        timeoutMs,
      );
      if (result.isError) {
        const count = this.recordFailure(breakerKey);
        const bounded = this.boundResult(definition.name, result, maxOutputChars, count, targetKey);
        this.pushTelemetry({
          toolName: definition.name,
          durationMs: Date.now() - startedAt,
          rawChars: bounded.rawChars,
          returnedChars: bounded.returnedChars,
          spilled: bounded.spilled,
          artifactId: bounded.artifactId,
          isError: true,
          consecutiveFailures: count,
        });
        return bounded.result;
      }

      this.consecutiveFailures.delete(breakerKey);
      const bounded = this.boundResult(definition.name, result, maxOutputChars, 0, targetKey);
      this.pushTelemetry({
        toolName: definition.name,
        durationMs: Date.now() - startedAt,
        rawChars: bounded.rawChars,
        returnedChars: bounded.returnedChars,
        spilled: bounded.spilled,
        artifactId: bounded.artifactId,
        isError: false,
        consecutiveFailures: 0,
      });
      return bounded.result;
    } catch (error) {
      const count = this.recordFailure(breakerKey);
      const baseMessage = error instanceof Error ? error.message : String(error);
      const text = count >= this.circuitBreakerThreshold
        ? `${baseMessage}\n${circuitBreakerHint(definition.name, targetKey, count)}`
        : baseMessage;
      this.pushTelemetry({
        toolName: definition.name,
        durationMs: Date.now() - startedAt,
        rawChars: baseMessage.length,
        returnedChars: text.length,
        spilled: false,
        isError: true,
        consecutiveFailures: count,
      });
      return { content: [{ type: 'text', text }], isError: true };
    } finally {
      combined.cleanup();
    }
  }

  private recordFailure(key: string) {
    const next = (this.consecutiveFailures.get(key) ?? 0) + 1;
    this.consecutiveFailures.set(key, next);
    return next;
  }

  private boundResult(
    toolName: string,
    result: AgentToolResult,
    maxOutputChars: number,
    failureCount: number,
    targetKey: string,
  ): { result: AgentToolResult; rawChars: number; returnedChars: number; spilled: boolean; artifactId?: string } {
    let rawChars = 0;
    let returnedChars = 0;
    let spilled = false;
    let lastArtifactId: string | undefined;

    const nextContent = result.content.map((block) => {
      if (block.type !== 'text') return block;
      rawChars += block.text.length;
      let text = block.text;
      if (maxOutputChars > 0 && text.length > maxOutputChars && toolName !== 'artifact_read') {
        const spill = this.spillOrTruncate(toolName, text, maxOutputChars);
        text = spill.text;
        spilled = spilled || spill.spilled;
        if (spill.artifactId) lastArtifactId = spill.artifactId;
      }
      if (result.isError && failureCount >= this.circuitBreakerThreshold) {
        text = `${text}\n${circuitBreakerHint(toolName, targetKey, failureCount)}`;
      }
      returnedChars += text.length;
      return { ...block, text };
    });

    return {
      result: { ...result, content: nextContent },
      rawChars,
      returnedChars,
      spilled,
      artifactId: lastArtifactId,
    };
  }

  private spillOrTruncate(toolName: string, text: string, maxChars: number) {
    const lineCount = text.split(/\r?\n/).length;
    const headBudget = Math.min(SPILL_HEAD_CHARS, Math.max(512, Math.floor(maxChars * 0.65)));
    const tailBudget = Math.min(SPILL_TAIL_CHARS, Math.max(256, Math.floor(maxChars * 0.25)));
    const head = text.slice(0, headBudget);
    const tail = text.slice(-tailBudget);
    const omitted = Math.max(0, text.length - head.length - tail.length);

    if (this.projectPath) {
      try {
        const dir = artifactsDirectory(this.projectPath);
        fs.mkdirSync(dir, { recursive: true });
        const safeName = toolName.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32);
        const artifactId = `tool-${safeName}-${crypto.randomUUID().slice(0, 8)}`;
        const target = resolveArtifactFilePath(this.projectPath, artifactId);
        fs.writeFileSync(target, text, 'utf8');
        const notice = `\n\n[... ${omitted} chars omitted; full output (${text.length} chars, ${lineCount} lines) saved to artifact "${artifactId}". Use artifact_read({ artifactId: "${artifactId}", pattern: "..." }) or offsetLine/limitLines to inspect specific slices. ...]\n\n`;
        return {
          text: `${head}${notice}${tail}`,
          spilled: true,
          artifactId,
        };
      } catch {
        // Fall back to bounded truncation if artifact storage is unavailable.
      }
    }

    const notice = `\n\n[... ${omitted} chars omitted (${text.length} chars, ${lineCount} lines total) ...]\n\n`;
    return {
      text: `${head}${notice}${tail}`,
      spilled: false,
      artifactId: undefined,
    };
  }

  private pushTelemetry(entry: ToolExecutionTelemetry) {
    this.telemetry.push(entry);
    if (this.telemetry.length > MAX_TELEMETRY_ENTRIES) {
      this.telemetry.splice(0, this.telemetry.length - MAX_TELEMETRY_ENTRIES);
    }
  }
}

function createScopedAbortController(outerSignal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : undefined;
  timer?.unref?.();
  return {
    controller,
    get timedOut() {
      return timedOut;
    },
    cleanup: () => {
      if (timer) clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

function runWithSignalRace(
  definition: AgentToolDefinition,
  input: unknown,
  signal: AbortSignal,
  isTimedOut: () => boolean,
  timeoutMs: number,
): Promise<AgentToolResult> {
  if (signal.aborted) {
    return Promise.resolve({
      content: [{
        type: 'text',
        text: isTimedOut()
          ? `Tool ${definition.name} timed out after ${timeoutMs}ms`
          : `Tool ${definition.name} was cancelled`,
      }],
      isError: true,
    });
  }
  const execution = Promise.resolve().then(() => definition.execute(input, { signal }));
  return new Promise<AgentToolResult>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      void execution.catch(() => {});
      resolve({
        content: [{
          type: 'text',
          text: isTimedOut()
            ? `Tool ${definition.name} timed out after ${timeoutMs}ms`
            : `Tool ${definition.name} was cancelled`,
        }],
        isError: true,
      });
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

function extractTargetKey(input: unknown): string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'default';
  const record = input as Record<string, unknown>;
  for (const field of ['url', 'assetId', 'targetId', 'taskId', 'stepId', 'tabId', 'sessionId', 'profileId', 'flowId', 'artifactId']) {
    const value = record[field];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 120);
  }
  return 'default';
}

function circuitBreakerHint(toolName: string, targetKey: string, count: number) {
  return `[Circuit breaker: ${toolName} failed ${count} consecutive times on "${targetKey}". Do not repeat the identical call; inspect current state/diagnostics or switch approach.]`;
}
