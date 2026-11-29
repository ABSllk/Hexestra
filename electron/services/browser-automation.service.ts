import { chromium, type Browser, type Page } from 'playwright-core';
import type { Rectangle, WebContents } from 'electron';
import type { BrowserEvaluationResult, BrowserPageSnapshot, BrowserStorageSnapshot } from '../contracts/browser';
import { IntegratedBrowserCdpTransport } from './browser-cdp-transport';

const PAGE_TIMEOUT_MS = 10_000;
const NAVIGATION_TIMEOUT_MS = 30_000;
export const DEFAULT_BROWSER_EVALUATE_TIMEOUT_MS = 15_000;
export const MIN_BROWSER_EVALUATE_TIMEOUT_MS = 1_000;
export const MAX_BROWSER_EVALUATE_TIMEOUT_MS = 60_000;

export interface BrowserActionOptions {
  signal?: AbortSignal;
}

export interface BrowserEvaluateOptions extends BrowserActionOptions {
  timeoutMs?: number;
}

export class BrowserAutomationSession {
  private transport: IntegratedBrowserCdpTransport | null = null;
  private browser: Browser | null = null;
  private page: Page | null = null;
  private connecting: Promise<Page> | null = null;
  private snapshotGeneration = 0;

  constructor(
    private readonly contents: WebContents,
    private readonly browserContextId: string,
    private readonly getBounds: () => Rectangle,
  ) {}

  async snapshot(options?: BrowserActionOptions): Promise<BrowserPageSnapshot> {
    const page = await this.getPage(options?.signal);
    const generation = ++this.snapshotGeneration;
    return this.runBounded(
      page.evaluate(({ generation }) => {
        const candidates = [...document.querySelectorAll<HTMLElement>(
          'a,button,input,textarea,select,[role="button"],[role="link"],[contenteditable="true"]',
        )].filter((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
        }).slice(0, 160);
        const elements = candidates.map((element, index) => {
          const ref = `p${generation}-${index + 1}`;
          element.setAttribute('data-hexestra-ref', ref);
          return {
            ref,
            tag: element.tagName.toLowerCase(),
            text: (
              element.innerText
              || element.getAttribute('aria-label')
              || element.getAttribute('placeholder')
              || element.getAttribute('value')
              || ''
            ).trim().slice(0, 240),
            type: element.getAttribute('type') || undefined,
          };
        });
        return {
          url: location.href,
          title: document.title,
          text: (document.body?.innerText || '').slice(0, 24_000),
          elements,
        };
      }, { generation }),
      PAGE_TIMEOUT_MS,
      this.timeoutMessage('reading the browser page snapshot', PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async readStorage(options?: BrowserActionOptions): Promise<BrowserStorageSnapshot> {
    const page = await this.getPage(options?.signal);
    return this.runBounded(
      page.evaluate(() => {
        const read = (storage: Storage) => {
          const values: Record<string, string> = {};
          for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (key === null) continue;
            const value = storage.getItem(key);
            if (value !== null) values[key] = value;
          }
          return values;
        };
        return {
          url: location.href,
          origin: location.origin,
          localStorage: read(localStorage),
          sessionStorage: read(sessionStorage),
        };
      }),
      PAGE_TIMEOUT_MS,
      this.timeoutMessage('reading browser storage', PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async evaluate(source: string, options?: BrowserEvaluateOptions): Promise<BrowserEvaluationResult> {
    const timeoutMs = clampEvaluateTimeout(options?.timeoutMs);
    const page = await this.getPage(options?.signal);
    const result: unknown = await this.runBounded(
      page.evaluate(source),
      timeoutMs,
      this.timeoutMessage('evaluating JavaScript in the browser tab', timeoutMs),
      options?.signal,
    );
    return { url: page.url(), result: result === undefined ? null : result };
  }

  async navigate(url: string, options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS }),
      NAVIGATION_TIMEOUT_MS + 2_000,
      this.timeoutMessage(`navigating to ${url}`, NAVIGATION_TIMEOUT_MS),
      options?.signal,
      true,
    );
    return { url: page.url(), title: await this.safePageTitle(page) };
  }

  async goBack(options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.goBack({ waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS }),
      NAVIGATION_TIMEOUT_MS + 2_000,
      this.timeoutMessage('navigating back', NAVIGATION_TIMEOUT_MS),
      options?.signal,
      true,
    );
    return { url: page.url(), title: await this.safePageTitle(page) };
  }

  async goForward(options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.goForward({ waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS }),
      NAVIGATION_TIMEOUT_MS + 2_000,
      this.timeoutMessage('navigating forward', NAVIGATION_TIMEOUT_MS),
      options?.signal,
      true,
    );
    return { url: page.url(), title: await this.safePageTitle(page) };
  }

  async reload(options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.reload({ waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS }),
      NAVIGATION_TIMEOUT_MS + 2_000,
      this.timeoutMessage('reloading the browser tab', NAVIGATION_TIMEOUT_MS),
      options?.signal,
      true,
    );
    return { url: page.url(), title: await this.safePageTitle(page) };
  }

  async click(ref: string, options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    // Navigation completion is observed explicitly through browser_wait/browser_read.
    await this.runBounded(
      page.locator(referenceSelector(ref)).click({ timeout: PAGE_TIMEOUT_MS, noWaitAfter: true }),
      PAGE_TIMEOUT_MS + 2_000,
      this.timeoutMessage(`clicking element ${ref}`, PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async fill(ref: string, text: string, submit = false, options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    const locator = page.locator(referenceSelector(ref));
    await this.runBounded(
      (async () => {
        await locator.fill(text, { timeout: PAGE_TIMEOUT_MS });
        if (submit) await locator.press('Enter', { timeout: PAGE_TIMEOUT_MS });
      })(),
      PAGE_TIMEOUT_MS * (submit ? 2 : 1) + 2_000,
      this.timeoutMessage(`filling element ${ref}`, PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async press(key: string, options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.keyboard.press(key),
      PAGE_TIMEOUT_MS,
      this.timeoutMessage(`pressing key ${key}`, PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async hover(ref: string, options?: BrowserActionOptions) {
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.locator(referenceSelector(ref)).hover({ timeout: PAGE_TIMEOUT_MS }),
      PAGE_TIMEOUT_MS + 2_000,
      this.timeoutMessage(`hovering element ${ref}`, PAGE_TIMEOUT_MS),
      options?.signal,
    );
  }

  async wait(milliseconds: number, options?: BrowserActionOptions) {
    const clamped = Math.max(0, Math.min(NAVIGATION_TIMEOUT_MS, Math.round(milliseconds)));
    const page = await this.getPage(options?.signal);
    await this.runBounded(
      page.waitForTimeout(clamped),
      clamped + 2_000,
      this.timeoutMessage(`waiting ${clamped}ms`, clamped),
      options?.signal,
    );
  }

  async screenshot(): Promise<{ mimeType: 'image/png'; base64: string }> {
    const image = await this.contents.capturePage();
    const bytes = image.toPNG();
    return { mimeType: 'image/png', base64: bytes.toString('base64') };
  }

  async handleDialog(accept: boolean, promptText?: string) {
    const page = await this.getPage();
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        page.removeListener('dialog', handler);
        reject(new Error('No browser dialog appeared before the timeout'));
      }, PAGE_TIMEOUT_MS);
      const handler = async (dialog: import('playwright-core').Dialog) => {
        clearTimeout(timeout);
        try {
          if (accept) await dialog.accept(promptText);
          else await dialog.dismiss();
          resolve();
        } catch (error) {
          reject(error);
        }
      };
      page.once('dialog', handler);
    });
  }

  dispose() {
    this.page = null;
    const browser = this.browser;
    this.browser = null;
    void browser?.close().catch(() => {});
    this.transport?.close();
    this.transport = null;
  }

  private recoverFromStall() {
    try {
      if (!this.contents.isDestroyed()) this.contents.stop();
    } catch {
      // Ignore stop failures when the view is closing.
    }
    this.dispose();
  }

  private async runBounded<T>(
    promise: Promise<T>,
    timeoutMs: number,
    timeoutMessage: string,
    signal?: AbortSignal,
    resetOnPlaywrightTimeout = false,
  ): Promise<T> {
    if (signal?.aborted) {
      this.recoverFromStall();
      throw new Error('Browser action was cancelled');
    }
    try {
      return await withTimeoutAndAbort(promise, timeoutMs, timeoutMessage, signal);
    } catch (error) {
      // Swallow any late rejection from the underlying Playwright promise after timeout/abort.
      void promise.catch(() => {});
      if (
        error instanceof BrowserActionTimeoutError
        || error instanceof BrowserActionCancelledError
        || (resetOnPlaywrightTimeout && isTimeoutError(error))
      ) {
        this.recoverFromStall();
      }
      throw error;
    }
  }

  private timeoutMessage(action: string, timeoutMs: number) {
    const url = this.contents.isDestroyed() ? '(destroyed)' : (this.contents.getURL() || '(blank)');
    const loading = !this.contents.isDestroyed() && this.contents.isLoadingMainFrame();
    return `Timed out after ${timeoutMs}ms while ${action} (url: ${url}, loading: ${loading}). The pending page load and CDP session were reset; verify the page state before retrying.`;
  }

  private async safePageTitle(page: Page) {
    try {
      return await withTimeoutAndAbort(page.title(), 2_000, 'Timed out reading browser title');
    } catch {
      return this.contents.isDestroyed() ? '' : this.contents.getTitle();
    }
  }

  private async getPage(signal?: AbortSignal): Promise<Page> {
    if (signal?.aborted) throw new BrowserActionCancelledError();
    if (this.page && !this.page.isClosed()) return this.page;
    if (this.connecting) {
      return withTimeoutAndAbort(
        this.connecting,
        PAGE_TIMEOUT_MS,
        'Timed out while establishing the Playwright CDP connection',
        signal,
      );
    }
    this.connecting = this.connect(signal).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  private async connect(signal?: AbortSignal): Promise<Page> {
    if (this.contents.isDestroyed()) throw new Error('Browser tab is no longer available');
    this.transport = new IntegratedBrowserCdpTransport(this.contents, this.browserContextId, this.getBounds);
    try {
      this.browser = await withTimeoutAndAbort(
        chromium.connectOverCDP(this.transport),
        PAGE_TIMEOUT_MS,
        'Timed out while establishing the Playwright CDP connection',
        signal,
      );
    } catch (error) {
      this.dispose();
      throw error;
    }

    const deadline = Date.now() + PAGE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        this.dispose();
        throw new BrowserActionCancelledError();
      }
      const page = this.browser.contexts().flatMap((context) => context.pages())[0];
      if (page) {
        page.setDefaultTimeout(PAGE_TIMEOUT_MS);
        page.once('close', () => {
          if (this.page === page) this.page = null;
        });
        this.page = page;
        return page;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    this.dispose();
    throw new Error('Timed out while connecting Playwright to the integrated browser');
  }
}

class BrowserActionTimeoutError extends Error {}
class BrowserActionCancelledError extends Error {
  constructor() {
    super('Browser action was cancelled');
  }
}

export function clampEvaluateTimeout(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) {
    return DEFAULT_BROWSER_EVALUATE_TIMEOUT_MS;
  }
  return Math.max(MIN_BROWSER_EVALUATE_TIMEOUT_MS, Math.min(MAX_BROWSER_EVALUATE_TIMEOUT_MS, Math.round(timeoutMs)));
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || /Timeout \d+ms exceeded/i.test(error.message));
}

function referenceSelector(ref: string) {
  if (!/^p\d+-\d+$/.test(ref)) throw new Error('Invalid or stale browser element reference');
  return `[data-hexestra-ref="${ref}"]`;
}

function withTimeoutAndAbort<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(new BrowserActionCancelledError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new BrowserActionCancelledError());
    };
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new BrowserActionTimeoutError(message));
    }, milliseconds);
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}
