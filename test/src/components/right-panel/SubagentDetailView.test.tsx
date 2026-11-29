import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SubagentRun } from '@/types';
import { SubagentDetailView } from '@/components/right-panel/SubagentDetailView';

const run: SubagentRun = {
  id: 'run-detail',
  taskId: 'task-detail',
  agentType: 'Explore',
  description: 'Review the response headers',
  status: 'completed',
  startedAt: '2026-08-06T00:00:00.000Z',
  updatedAt: '2026-08-06T00:00:04.000Z',
  endedAt: '2026-08-06T00:00:04.000Z',
  usage: { totalTokens: 64, toolUses: 1, durationMs: 4_000 },
  activities: [
    { id: 'thinking', kind: 'thinking', status: 'complete', content: 'Check the cache headers.' },
    { id: 'tool', kind: 'tool', status: 'complete', toolName: 'Read', label: 'Read', output: 'cache-control: no-store' },
    { id: 'text', kind: 'text', status: 'complete', content: 'Headers reviewed.' },
  ],
  output: 'No issue found.',
};

describe('SubagentDetailView', () => {
  it('prioritizes the result, collapses the transcript and returns with Back or Escape', () => {
    const onBack = vi.fn();
    render(<SubagentDetailView run={run} onBack={onBack} />);

    expect(screen.getByText('Explore')).toBeInTheDocument();
    expect(screen.getByText('Headers reviewed.')).toBeInTheDocument();
    expect(screen.getByText('No issue found.')).toBeInTheDocument();
    expect(screen.getByText('64 tokens')).toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(screen.getByText('Thinking').closest('details')).not.toHaveAttribute('open');
    const history = screen.getByText('Execution history').closest('details');
    expect(history).not.toHaveAttribute('open');
    expect(screen.getByText('No issue found.').compareDocumentPosition(history!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onBack).toHaveBeenCalledTimes(1);
    screen.getByRole('button', { name: /back to conversation/i }).click();
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('shows live progress and prioritizes a failure reason once the run ends', () => {
    const onBack = vi.fn();
    const { rerender } = render(<SubagentDetailView onBack={onBack} run={{
      ...run, status: 'running', output: undefined, summary: run.description, lastToolName: 'Read files',
    }} />);
    expect(screen.getAllByText(run.description)).toHaveLength(1);
    expect(screen.getByText('Read files')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Execution history' })).toBeVisible();

    rerender(<SubagentDetailView onBack={onBack} run={{ ...run, status: 'failed', output: 'File unavailable.', error: 'File unavailable.' }} />);
    expect(screen.getByRole('heading', { name: 'Failure reason' })).toBeVisible();
    expect(screen.getAllByText('File unavailable.')).toHaveLength(1);
    expect(screen.getByText('Execution history').closest('details')).not.toHaveAttribute('open');
  });
});
