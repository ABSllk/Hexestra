import type { TaskContextPackage } from '../contracts/tasks';
import type {
  FindingRecord,
  StoredTarget,
  VulnerabilityRecord,
} from './asset-graph.repository';
import type { AssetRecord } from './asset-record';
import type { PentestTask } from './ptt-markdown';

export const DEFAULT_PROACTIVE_ACTIVITY_THRESHOLD = 120;

export type ProjectBriefReason =
  | 'new_session'
  | 'post_compaction'
  | 'proactive_compaction'
  | 'context_overflow_recovery';

export interface ProjectBriefCapsuleInput {
  reason: ProjectBriefReason;
  projectName?: string;
  targets?: readonly Pick<StoredTarget, 'id' | 'ip' | 'hostname' | 'status' | 'vulnCount' | 'ports'>[];
  assets?: readonly Pick<AssetRecord, 'id' | 'type' | 'label' | 'status' | 'vulnCount'>[];
  findings?: readonly Pick<FindingRecord, 'id' | 'assetId' | 'title' | 'kind' | 'status' | 'confidence'>[];
  vulnerabilities?: readonly Pick<VulnerabilityRecord, 'id' | 'assetId' | 'title' | 'severity' | 'status'>[];
  tasks?: readonly Pick<PentestTask, 'id' | 'kind' | 'title' | 'status'>[];
  taskContext?: TaskContextPackage;
  evidenceCount?: number;
  reportCount?: number;
}

const OVERFLOW_ERROR_PATTERNS = [
  /prompt\s+is\s+too\s+long/i,
  /context[_\s-]+length[_\s-]+exceeded/i,
  /maximum\s+context\s+length/i,
  /input\s+(?:is\s+)?too\s+long/i,
  /token(?:s)?\s+(?:limit|exceed|too\s+many)/i,
  /\b(?:http\s*)?413\b/i,
  /request_too_large/i,
  /payload\s+too\s+large/i,
];

export function isContextOverflowError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? '');
  return OVERFLOW_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Builds a compact, session-agnostic project brief purely from existing
 * Hexestra project records (Assets/Targets, Findings, Vulnerabilities, PTT).
 * Returns null for brand-new empty projects so no unnecessary noise is injected.
 */
export function buildProjectBriefCapsule(input: ProjectBriefCapsuleInput): string | null {
  const targets = input.targets ?? [];
  const assets = input.assets ?? [];
  const activeFindings = (input.findings ?? []).filter((item) => item.status !== 'archived');
  const vulnerabilities = input.vulnerabilities ?? [];
  const objectives = (input.tasks ?? []).filter((task) => task.kind === 'objective');
  const objective = input.taskContext?.objective;
  const activeStep = input.taskContext?.activeStep;

  if (
    targets.length === 0
    && assets.length === 0
    && activeFindings.length === 0
    && vulnerabilities.length === 0
    && objectives.length === 0
    && !objective
  ) {
    return null;
  }

  const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const sortedVulns = [...vulnerabilities]
    .sort((a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9))
    .slice(0, 15)
    .map((v) => ({
      id: v.id,
      assetId: v.assetId,
      title: v.title,
      severity: v.severity,
      status: v.status,
    }));

  const topFindings = activeFindings.slice(0, 15).map((f) => ({
    id: f.id,
    ...(f.assetId ? { assetId: f.assetId } : {}),
    title: f.title,
    kind: f.kind,
    status: f.status,
  }));

  const topTargets = targets.slice(0, 12).map((t) => ({
    id: t.id,
    ip: t.ip,
    ...(t.hostname ? { hostname: t.hostname } : {}),
    status: t.status,
    openPorts: t.ports.filter((p) => p.state === 'open').length,
    vulnCount: t.vulnCount,
  }));

  const payload = {
    reason: input.reason,
    ...(input.projectName ? { projectName: input.projectName } : {}),
    note: 'Project-level state snapshot from Hexestra SQLite/NetMap/ptt.md (session-agnostic). Use record_get(kind, id) or list tools for full details; do not re-verify already confirmed records unless needed.',
    counts: {
      hosts: targets.length,
      nonHostAssets: assets.length,
      findings: activeFindings.length,
      vulnerabilities: vulnerabilities.length,
      evidence: input.evidenceCount ?? 0,
      reports: input.reportCount ?? 0,
      objectivesCompleted: objectives.filter((t) => t.status === 'completed').length,
      objectivesTotal: objectives.length,
    },
    ...(objective ? {
      focusedObjective: {
        id: objective.id,
        title: objective.title,
        status: objective.status,
        pendingCriteria: objective.successCriteria
          .filter((c) => !c.completed)
          .map((c) => ({ id: c.id, text: c.text })),
      },
    } : {}),
    ...(activeStep ? {
      activeStep: {
        id: activeStep.id,
        order: activeStep.order,
        title: activeStep.title,
        status: activeStep.status,
        ...(activeStep.resultSummary ? { resultSummary: activeStep.resultSummary.slice(0, 200) } : {}),
      },
    } : {}),
    ...(topTargets.length ? { hosts: topTargets } : {}),
    ...(sortedVulns.length ? { vulnerabilities: sortedVulns } : {}),
    ...(topFindings.length ? { findings: topFindings } : {}),
  };

  return [
    `<hexestra_project_brief version="1" reason="${input.reason}">`,
    JSON.stringify(payload),
    '</hexestra_project_brief>',
  ].join('\n');
}

export class CompactionGuard {
  private readonly lastCheckpointActivityCount = new Map<string, number>();
  private readonly inFlight = new Set<string>();
  private readonly overflowRetries = new Set<string>();

  constructor(private readonly activityThreshold = DEFAULT_PROACTIVE_ACTIVITY_THRESHOLD) {}

  shouldProactivelyCompact(runtimeKey: string, currentActivityCount: number): boolean {
    if (this.inFlight.has(runtimeKey)) return false;
    const baseline = this.lastCheckpointActivityCount.get(runtimeKey) ?? 0;
    return currentActivityCount - baseline >= this.activityThreshold;
  }

  beginCompaction(runtimeKey: string): boolean {
    if (this.inFlight.has(runtimeKey)) return false;
    this.inFlight.add(runtimeKey);
    return true;
  }

  finishCompaction(runtimeKey: string, currentActivityCount: number) {
    this.inFlight.delete(runtimeKey);
    this.lastCheckpointActivityCount.set(runtimeKey, currentActivityCount);
  }

  claimOverflowRetry(runtimeKey: string, turnId: string): boolean {
    const key = `${runtimeKey}\u0000${turnId}`;
    if (this.overflowRetries.has(key) || this.inFlight.has(runtimeKey)) return false;
    this.overflowRetries.add(key);
    return true;
  }

  clearOverflowRetry(runtimeKey: string, turnId: string) {
    this.overflowRetries.delete(`${runtimeKey}\u0000${turnId}`);
  }

  resetRuntime(runtimeKey: string) {
    this.inFlight.delete(runtimeKey);
    this.lastCheckpointActivityCount.delete(runtimeKey);
    for (const key of this.overflowRetries) {
      if (key.startsWith(`${runtimeKey}\u0000`)) this.overflowRetries.delete(key);
    }
  }
}
