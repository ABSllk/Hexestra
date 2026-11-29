import { useEffect, useState } from 'react';
import type { SubagentRun } from '@/types';

export const subagentStatus = {
  pending: { label: 'agent.subagentQueued', color: 'text-text-muted', dot: 'bg-text-muted' },
  running: { label: 'agent.subagentRunning', color: 'text-accent-blue', dot: 'bg-accent-blue' },
  completed: { label: 'agent.subagentCompleted', color: 'text-accent-green', dot: 'bg-accent-green' },
  failed: { label: 'agent.subagentFailed', color: 'text-severity-critical', dot: 'bg-severity-critical' },
  interrupted: { label: 'agent.subagentInterrupted', color: 'text-severity-medium', dot: 'bg-severity-medium' },
  stopped: { label: 'agent.subagentStopped', color: 'text-severity-medium', dot: 'bg-severity-medium' },
  killed: { label: 'agent.subagentStopped', color: 'text-severity-medium', dot: 'bg-severity-medium' },
} as const satisfies Record<SubagentRun['status'], { label: string; color: string; dot: string }>;

export function isLiveSubagent(run: SubagentRun) {
  return run.status === 'pending' || run.status === 'running';
}

export function formatSubagentDuration(run: SubagentRun, now = Date.now()) {
  const started = Date.parse(run.startedAt);
  const authoritativeDuration = run.usage?.durationMs;
  const ended = isLiveSubagent(run) ? now : Date.parse(run.endedAt ?? run.updatedAt);
  const milliseconds = authoritativeDuration !== undefined && !isLiveSubagent(run)
    ? authoritativeDuration
    : ended - started;
  if (!Number.isFinite(started) || !Number.isFinite(milliseconds)) return '—';
  const seconds = Math.max(0, Math.round(milliseconds / 1_000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

let sharedClockTimer: number | null = null;
const sharedClockSubscribers = new Set<(now: number) => void>();

function subscribeSharedClock(listener: (now: number) => void) {
  sharedClockSubscribers.add(listener);
  if (sharedClockTimer === null) {
    sharedClockTimer = window.setInterval(() => {
      const now = Date.now();
      sharedClockSubscribers.forEach((subscriber) => subscriber(now));
    }, 1_000);
  }
  return () => {
    sharedClockSubscribers.delete(listener);
    if (sharedClockSubscribers.size === 0 && sharedClockTimer !== null) {
      window.clearInterval(sharedClockTimer);
      sharedClockTimer = null;
    }
  };
}

/** A single process-local one-second clock serves all visible live subagents. */
export function useSubagentClock(run?: SubagentRun) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!run || !isLiveSubagent(run)) return;
    return subscribeSharedClock(setNow);
  }, [run?.status]);
  return run ? formatSubagentDuration(run, now) : '—';
}

export function subagentTitle(run: Pick<SubagentRun, 'description' | 'agentType'>, fallback = 'Subagent') {
  return run.description?.trim() || run.agentType?.trim() || fallback;
}

export function subagentStatusText(
  run: Pick<SubagentRun, 'description' | 'summary' | 'lastToolName' | 'status'>,
  fallback = run.status === 'pending' ? 'Queued' : 'Waiting for subagent output...',
) {
  const summary = run.summary?.trim();
  return (summary !== run.description?.trim() && summary) || run.lastToolName?.trim() || fallback;
}
