import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TabBar } from '@/components/center-panel/TabBar';
import { useTabStore } from '@/stores';

describe('TabBar', () => {
  beforeEach(() => {
    useTabStore.setState({
      tabs: [
        { id: 'welcome-0', type: 'welcome', title: 'Welcome', closable: true },
        { id: 'terminal-1', type: 'terminal', title: 'Short', closable: true },
        { id: 'editor-2', type: 'editor', title: 'A much longer tab title', closable: true },
      ],
      activeTabId: 'welcome-0',
      nextTabNumber: 3,
    });
  });

  it('renders every tab with the same fixed width', () => {
    render(<TabBar />);

    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveClass('w-40', 'flex-none');
    }
  });

  it('closes Welcome and creates an active, closable Welcome from the trailing add button', () => {
    render(<TabBar />);
    fireEvent.click(screen.getByRole('button', { name: 'Close Welcome' }));
    expect(useTabStore.getState().tabs.some((tab) => tab.type === 'welcome')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'New welcome tab' }));
    expect(useTabStore.getState().activeTab()).toMatchObject({ type: 'welcome', closable: true });
    expect(screen.getByRole('tab', { name: /Welcome/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('converts a vertical wheel gesture into horizontal scrolling when tabs overflow', () => {
    render(<TabBar />);
    const tabList = screen.getByRole('tablist');
    Object.defineProperties(tabList, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: 480 },
    });
    tabList.scrollLeft = 0;

    fireEvent.wheel(tabList, { deltaX: 0, deltaY: 80 });

    expect(tabList.scrollLeft).toBe(80);
  });

  it.each([
    { scrollWidth: 320, deltaX: 0, deltaY: 80 },
    { scrollWidth: 480, deltaX: 80, deltaY: 10 },
  ])('leaves the wheel gesture to the browser (width $scrollWidth, deltaX $deltaX)', ({ scrollWidth, deltaX, deltaY }) => {
    render(<TabBar />);
    const tabList = screen.getByRole('tablist');
    Object.defineProperties(tabList, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: scrollWidth },
    });

    expect(fireEvent.wheel(tabList, { deltaX, deltaY })).toBe(true);
    expect(tabList.scrollLeft).toBe(0);
  });

  it('moves selection and focus together with arrows, Home and End', () => {
    render(<TabBar />);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();

    for (const [key, index] of [['ArrowLeft', 2], ['ArrowRight', 0], ['End', 2], ['Home', 0]] as const) {
      fireEvent.keyDown(document.activeElement!, { key });

      expect(tabs[index]).toHaveFocus();
      expect(screen.getByRole('tab', { selected: true })).toBe(tabs[index]);
      for (const [tabIndex, tab] of tabs.entries()) {
        expect(tab).toHaveAttribute('tabindex', tabIndex === index ? '0' : '-1');
      }
    }
  });

  it('keeps the active tab visible when selection changes', () => {
    render(<TabBar />);
    const target = screen.getByRole('tab', { name: /A much longer tab title/ });
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;

    fireEvent.click(target);

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });
});
