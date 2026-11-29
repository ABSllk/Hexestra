import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore, useSessionStore, useTabStore } from '@/stores';
import type { AskUserQuestionRequest } from '@/types';
import { AIChatSidebar } from '@/components/right-panel/AIChatSidebar';

const questionRequest: AskUserQuestionRequest = {
  kind: 'ask_user_question',
  id: 'question-layout',
  toolUseId: 'tool-layout',
  toolName: 'AskUserQuestion',
  createdAt: '2026-07-31T00:00:00.000Z',
  questions: [{
    question: 'Which target should be prioritized?',
    header: 'Target',
    options: [{ label: 'Web', description: 'Start with the web application' }],
    multiSelect: false,
  }],
};

describe('AIChatSidebar interaction layout', () => {
  beforeEach(() => {
    useTabStore.setState({ tabs: [], activeTabId: null });
    useSessionStore.setState({ findings: [], vulnerabilities: [], evidenceRecords: [], reports: [] });
    useChatStore.setState({
      activeProjectId: 'project-a',
      messages: [],
      pendingToolRequest: questionRequest,
      isProcessing: true,
      contextTabs: [],
      subscribeToAgent: () => () => {},
      syncContextTabs: vi.fn(),
    });
  });

  it('docks a pending question inside the constrained chat workspace', () => {
    render(<AIChatSidebar />);

    const workspace = screen.getByTestId('chat-workspace');
    const dock = screen.getByTestId('agent-interaction-dock');
    const composer = screen.getByPlaceholderText('Message AI assistant...').closest<HTMLDivElement>('div.shrink-0');

    expect(workspace).toContainElement(dock);
    expect(workspace).toContainElement(composer);
    expect(dock).toHaveClass('max-h-[60%]', 'overflow-y-auto', 'shrink-0', 'z-20');
    expect(dock.compareDocumentPosition(composer as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Agent question' })).not.toHaveClass('max-h-[58vh]');
  });

  it('keeps conversation controls in the title bar without a separate history row', () => {
    render(<AIChatSidebar />);
    const history = screen.getByRole('button', { name: 'Conversation history' });
    const header = history.closest('header');
    expect(header).not.toBeNull();
    expect(header).toContainElement(screen.getByRole('button', { name: 'New conversation' }));
    expect(screen.queryByRole('combobox', { name: 'Select conversation' })).not.toBeInTheDocument();
  });

  it.each([0, 120])('restores subagent origin focus and scroll offset %i', async (scrollTop) => {
    useChatStore.setState({
      activeBranchId: 'branch-a',
      pendingToolRequest: null,
      subagentView: 'conversation',
      selectedSubagentRunId: null,
      subagentRuns: [{
        id: 'run-docs', taskId: 'task-docs', description: 'Check documentation', status: 'completed',
        startedAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-11-20T00:00:08.000Z', activities: [],
        output: 'Documentation checked.',
      }],
      messages: [{
        id: 'message-docs', role: 'assistant', content: '', status: 'complete', timestamp: '2026-11-20T00:00:00.000Z',
        activities: [{ id: 'activity-docs', kind: 'tool', status: 'complete', subagentRunId: 'run-docs' }],
      }],
    });
    render(<AIChatSidebar />);
    const row = screen.getByRole('button', { name: /check documentation/i });
    row.closest('.overflow-y-auto')!.scrollTop = scrollTop;

    fireEvent.click(row);
    expect(screen.getByText('Documentation checked.')).toBeVisible();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back to conversation' }), { key: 'Escape' });

    const restoredRow = screen.getByRole('button', { name: /check documentation/i });
    const scroller = restoredRow.closest('.overflow-y-auto')!;
    Object.defineProperty(scroller, 'scrollHeight', { value: 500 });
    await waitFor(() => expect(restoredRow).toHaveFocus());
    expect(scroller.scrollTop).toBe(scrollTop);
  });

  it('projects only the active managed record into the context indicator', async () => {
    useTabStore.setState({
      tabs: [
        { id: 'record-finding', type: 'record', title: 'Old finding title', closable: true, data: { recordKind: 'finding', recordId: 'finding-1' } },
        { id: 'record-evidence', type: 'record', title: 'Old evidence title', closable: true, data: { recordKind: 'evidence', recordId: 'evidence-1' } },
      ],
      activeTabId: 'record-evidence',
    });
    useSessionStore.setState({
      findings: [{
        id: 'finding-1', title: 'Finding', kind: 'lead', confidence: 'high', status: 'active',
        description: 'Finding body', evidenceIds: [], createdAt: '', updatedAt: '',
      }],
      evidenceRecords: [{
        id: 'evidence-1', assetId: 'asset-1', title: 'Current evidence', tool: 'curl', kind: 'http',
        content: 'Latest response', findingIds: [], vulnerabilityIds: [], observedAt: '', updatedAt: '',
      }],
    });

    render(<AIChatSidebar />);

    const syncContextTabs = vi.mocked(useChatStore.getState().syncContextTabs);
    await waitFor(() => expect(syncContextTabs).toHaveBeenCalledWith([
      expect.objectContaining({
        tabId: 'record-evidence',
        title: 'Current evidence',
        type: 'record',
        contentPreview: expect.stringContaining('Latest response'),
      }),
    ]));
  });
});
