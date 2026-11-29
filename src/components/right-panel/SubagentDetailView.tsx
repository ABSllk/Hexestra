import { useEffect, useRef } from 'react';
import { EmptyState, Icon } from '@/components/shared';
import type { SubagentRun } from '@/types';
import { useI18n } from '@/i18n';
import { useChatStore } from '@/stores';
import { AgentActivityList } from './AgentTimelineMessage';
import { isLiveSubagent, subagentStatus, subagentStatusText, subagentTitle, useSubagentClock } from './subagent-presentation';

export function SubagentDetailView({ run, onBack }: { run?: SubagentRun; onBack: () => void }) {
  const { t, language } = useI18n();
  const runId = run?.id;
  const loadSubagentDetail = useChatStore((state) => state.loadSubagentDetail);
  const isLoading = useChatStore((state) => state.loadingSubagentDetail === runId);
  const initialLoadRef = useRef<string>();
  const backRef = useRef<HTMLButtonElement>(null);
  const duration = useSubagentClock(run);
  const title = run && subagentTitle(run, t('agent.subagent'));
  const live = run && isLiveSubagent(run);
  const summary = run?.summary?.trim();
  const result = run?.output?.trim() || (run?.status === 'completed' && summary !== title ? summary : undefined);
  const error = run?.error?.trim();
  const toolUses = run?.usage?.toolUses ?? (run && !run.hiddenActivityCount
    ? run.activities.filter((activity) => activity.kind === 'tool').length
    : undefined);

  useEffect(() => {
    if (!runId || initialLoadRef.current === runId) return;
    initialLoadRef.current = runId;
    void loadSubagentDetail(runId);
  }, [loadSubagentDetail, runId]);

  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, [runId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  const execution = run && (
    <Execution run={run} hasOutcome={Boolean(result || error)} loading={isLoading} onLoadEarlier={() => void loadSubagentDetail(run.id)} />
  );

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden bg-panel" aria-label={t('agent.subagent')}>
      <header className="shrink-0 border-b border-border-subtle px-3 py-1.5">
        <button ref={backRef} type="button" className="ui-hover-row flex min-h-8 items-center gap-1.5 px-1.5 text-xs text-text-secondary focus-visible:outline focus-visible:outline-focus" onClick={onBack}>
          <Icon name="chevron-left" size={15} />
          {t('agent.subagentBack')}
        </button>
      </header>
      {run ? (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <header className="space-y-1.5">
            <h2 className="wrap-anywhere text-sm font-semibold text-text-primary">{title}</h2>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-[11px] text-text-muted">
              <span className={subagentStatus[run.status].color}>{t(subagentStatus[run.status].label)}</span>
              {duration !== '—' && <span className="tabular-nums">{duration}</span>}
              {toolUses !== undefined && (
                <span>{t('agent.subagentToolCount', { count: toolUses.toLocaleString(language) })}</span>
              )}
              {run.usage?.totalTokens !== undefined && (
                <span>{t('agent.subagentTokenCount', { count: run.usage.totalTokens.toLocaleString(language) })}</span>
              )}
              {run.agentType?.trim() && run.agentType.trim() !== title && <span>{run.agentType.trim()}</span>}
            </div>
          </header>

          {live && execution}
          {error && <Outcome title={t('agent.subagentError')} content={error} />}
          {result && result !== error && <Outcome title={t('agent.subagentFinalOutput')} content={result} />}
          {!live && execution}
        </div>
      ) : (
        <EmptyState icon="bot" title={t('agent.subagentUnavailable')} />
      )}
    </section>
  );
}

function Outcome({ title, content }: { title: string; content: string }) {
  return (
    <section className="space-y-1.5 border-t border-border-subtle pt-3">
      <h3 className="text-xs font-semibold text-text-primary">{title}</h3>
      <p className="wrap-anywhere whitespace-pre-wrap text-[13px] leading-5 text-text-secondary">{content}</p>
    </section>
  );
}

function Execution({ run, hasOutcome, loading, onLoadEarlier }: {
  run: SubagentRun;
  hasOutcome: boolean;
  loading: boolean;
  onLoadEarlier: () => void;
}) {
  const { t } = useI18n();
  const live = isLiveSubagent(run);
  const progress = live ? subagentStatusText(run, '') : '';
  const hasActivity = Boolean(run.activities.length || run.hiddenActivityCount);
  const content = (
    <div className="mt-2 space-y-2">
      {progress && <p className="wrap-anywhere text-xs text-text-secondary">{progress}</p>}
      {hasActivity && (
        <AgentActivityList
          activities={run.activities}
          compact
          hiddenActivityCount={run.hiddenActivityCount}
          loadingEarlierActivities={loading}
          onLoadEarlierActivities={onLoadEarlier}
        />
      )}
      {!progress && !hasActivity && (
        <p className="text-xs text-text-muted">
          {t(loading ? 'common.loading' : live ? 'agent.subagentWaiting' : 'agent.subagentNoActivity')}
        </p>
      )}
    </div>
  );

  if (!live && hasOutcome) {
    if (!hasActivity && !loading) return null;
    return (
      <details className="group border-t border-border-subtle pt-3">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-text-secondary hover:text-text-primary focus-visible:outline focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <Icon name="chevron-right" size={12} className="group-open:rotate-90" />
          {t('agent.subagentActivity')}
        </summary>
        {content}
      </details>
    );
  }

  return (
    <section className="border-t border-border-subtle pt-3">
      <h3 className="text-xs font-semibold text-text-primary">{t('agent.subagentActivity')}</h3>
      {content}
    </section>
  );
}
