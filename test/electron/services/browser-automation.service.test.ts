import { EventEmitter } from 'events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';

const mocks = vi.hoisted(() => ({
  connectOverCDP: vi.fn(),
}));

vi.mock('playwright-core', () => ({
  chromium: {
    connectOverCDP: mocks.connectOverCDP,
  },
}));

import {
  BrowserAutomationSession,
  clampEvaluateTimeout,
  DEFAULT_BROWSER_EVALUATE_TIMEOUT_MS,
  MAX_BROWSER_EVALUATE_TIMEOUT_MS,
  MIN_BROWSER_EVALUATE_TIMEOUT_MS,
} from '@electron/services/browser-automation.service';
import { IntegratedBrowserCdpTransport } from '@electron/services/browser-cdp-transport';

function createFakeContents() {
  const contentsEmitter = new EventEmitter();
  const debuggerEmitter = new EventEmitter();
  let attached = false;
  const fakeDebugger = Object.assign(debuggerEmitter, {
    isAttached: vi.fn(() => attached),
    attach: vi.fn(() => { attached = true; }),
    detach: vi.fn(() => { attached = false; }),
    sendCommand: vi.fn(async () => ({})),
  });
  const contents = Object.assign(contentsEmitter, {
    id: 42,
    debugger: fakeDebugger,
    isDestroyed: vi.fn(() => false),
    isLoadingMainFrame: vi.fn(() => true),
    getURL: vi.fn(() => 'http://192.168.1.70/doc/page/login.asp'),
    getTitle: vi.fn(() => 'Login'),
    getUserAgent: vi.fn(() => 'HexestraTest'),
    getOrCreateDevToolsTargetId: vi.fn(() => 'target-42'),
    stop: vi.fn(),
    focus: vi.fn(),
    capturePage: vi.fn(),
  });
  return { contents: contents as unknown as WebContents, fakeContents: contents, fakeDebugger };
}

function createFakePage(overrides: Record<string, unknown> = {}) {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    isClosed: vi.fn(() => false),
    setDefaultTimeout: vi.fn(),
    url: vi.fn(() => 'http://192.168.1.70/doc/page/login.asp'),
    title: vi.fn(async () => 'Login'),
    evaluate: vi.fn(async () => 'ok'),
    goto: vi.fn(async () => null),
    ...overrides,
  });
}

function createFakeBrowser(page: ReturnType<typeof createFakePage>) {
  return {
    contexts: () => [{ pages: () => [page] }],
    close: vi.fn(async () => undefined),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('BrowserAutomationSession resilience', () => {
  it('clamps evaluate timeout within safe bounds', () => {
    expect(clampEvaluateTimeout(undefined)).toBe(DEFAULT_BROWSER_EVALUATE_TIMEOUT_MS);
    expect(clampEvaluateTimeout(10)).toBe(MIN_BROWSER_EVALUATE_TIMEOUT_MS);
    expect(clampEvaluateTimeout(999_999)).toBe(MAX_BROWSER_EVALUATE_TIMEOUT_MS);
    expect(clampEvaluateTimeout(5_500.4)).toBe(5_500);
  });

  it('times out a hung page.evaluate, stops the tab load, and resets CDP for the next call', async () => {
    vi.useFakeTimers();
    const { contents, fakeContents, fakeDebugger } = createFakeContents();
    const hungPage = createFakePage({
      evaluate: vi.fn(() => new Promise(() => {})),
    });
    const healthyPage = createFakePage({
      evaluate: vi.fn(async () => ({ ok: true })),
    });
    const firstBrowser = createFakeBrowser(hungPage);
    const secondBrowser = createFakeBrowser(healthyPage);
    mocks.connectOverCDP
      .mockResolvedValueOnce(firstBrowser)
      .mockResolvedValueOnce(secondBrowser);

    const session = new BrowserAutomationSession(contents, 'project-1', () => ({ x: 0, y: 0, width: 800, height: 600 }));
    const evalPromise = session.evaluate('window.location.href', { timeoutMs: 1_500 });
    const expectation = expect(evalPromise).rejects.toThrow(/Timed out after 1500ms.*192\.168\.1\.70.*loading: true/);
    await vi.advanceTimersByTimeAsync(1_600);
    await expectation;

    expect(fakeContents.stop).toHaveBeenCalledOnce();
    expect(firstBrowser.close).toHaveBeenCalledOnce();
    expect(fakeDebugger.detach).toHaveBeenCalledOnce();

    // Subsequent evaluate reconnects cleanly instead of reusing the wedged session.
    vi.useRealTimers();
    await expect(session.evaluate('({ ok: true })')).resolves.toEqual({
      url: 'http://192.168.1.70/doc/page/login.asp',
      result: { ok: true },
    });
    expect(mocks.connectOverCDP).toHaveBeenCalledTimes(2);
    session.dispose();
  });

  it('aborts an in-flight evaluate immediately when AbortSignal fires and resets CDP', async () => {
    const { contents, fakeContents } = createFakeContents();
    const hungPage = createFakePage({
      evaluate: vi.fn(() => new Promise(() => {})),
    });
    const browser = createFakeBrowser(hungPage);
    mocks.connectOverCDP.mockResolvedValueOnce(browser);

    const controller = new AbortController();
    const session = new BrowserAutomationSession(contents, 'project-1', () => ({ x: 0, y: 0, width: 800, height: 600 }));
    const evalPromise = session.evaluate('while(true){}', { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);

    await expect(evalPromise).rejects.toThrow('Browser action was cancelled');
    expect(fakeContents.stop).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
  });

  it('stops loading and disposes CDP when Playwright page.goto times out', async () => {
    const { contents, fakeContents } = createFakeContents();
    const timeoutError = new Error('page.goto: Timeout 30000ms exceeded.');
    timeoutError.name = 'TimeoutError';
    const page = createFakePage({
      goto: vi.fn(async () => { throw timeoutError; }),
    });
    const browser = createFakeBrowser(page);
    mocks.connectOverCDP.mockResolvedValueOnce(browser);

    const session = new BrowserAutomationSession(contents, 'project-1', () => ({ x: 0, y: 0, width: 800, height: 600 }));
    await expect(session.navigate('http://192.168.1.70/')).rejects.toThrow('Timeout 30000ms exceeded');
    expect(fakeContents.stop).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
  });
});

describe('IntegratedBrowserCdpTransport lifecycle', () => {
  it('closes transport and notifies Playwright when Electron debugger detaches or renderer crashes', () => {
    const { contents, fakeContents, fakeDebugger } = createFakeContents();
    const transport = new IntegratedBrowserCdpTransport(contents, 'project-1', () => ({ x: 0, y: 0, width: 800, height: 600 }));
    const onclose = vi.fn();
    transport.onclose = onclose;

    fakeDebugger.emit('detach', {}, 'target_closed');
    expect(onclose).toHaveBeenCalledWith('Electron debugger detached (target_closed)');

    const second = createFakeContents();
    const transport2 = new IntegratedBrowserCdpTransport(second.contents, 'project-1', () => ({ x: 0, y: 0, width: 800, height: 600 }));
    const onclose2 = vi.fn();
    transport2.onclose = onclose2;
    second.fakeContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    expect(onclose2).toHaveBeenCalledWith('Browser renderer process gone (crashed)');
    expect(fakeContents.listenerCount('render-process-gone')).toBe(0);
  });
});
