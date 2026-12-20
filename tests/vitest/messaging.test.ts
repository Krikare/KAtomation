import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionMessage } from '../../src/shared/types';

type RuntimeListener = (
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
) => boolean | void;

describe('extension messaging chain', () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = '';
  });

  it('content script answers PING with PONG and acknowledges Start, Pause, and Stop', async () => {
    const listeners: RuntimeListener[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
        onMessage: {
          addListener: (fn: RuntimeListener) => listeners.push(fn),
        },
        sendMessage: vi.fn(async () => ({ ok: true })),
      },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
      },
    });
    delete (globalThis as { __katomationContentInitialized?: boolean }).__katomationContentInitialized;

    await import('../../src/content/content');
    expect(listeners.length).toBeGreaterThan(0);
    const listener = listeners[0]!;

    const send = (msg: ExtensionMessage) =>
      new Promise<Record<string, unknown>>((resolve) => {
        listener(msg, { tab: { id: 42 } as chrome.tabs.Tab }, (resp) =>
          resolve(resp as Record<string, unknown>),
        );
      });

    const pong = await send({ type: 'PING' });
    expect(pong.ok).toBe(true);
    expect(pong.pong).toMatchObject({
      type: 'PONG',
      version: '1.0.0',
      state: 'IDLE',
    });

    const startAck = await send({ type: 'START_AUTOMATION' });
    expect(startAck.ok).toBe(true);
    expect(startAck.ack).toMatchObject({ command: 'START_AUTOMATION', accepted: true, tabId: 42 });

    const pauseAck = await send({ type: 'PAUSE_AUTOMATION' });
    expect(pauseAck.ok).toBe(true);
    expect(pauseAck.ack).toMatchObject({ command: 'PAUSE_AUTOMATION', accepted: true, tabId: 42 });
    expect((pauseAck.automation as { paused: boolean; state: string }).paused).toBe(true);
    expect((pauseAck.automation as { state: string }).state).toBe('PAUSED');

    const stopAck = await send({ type: 'STOP_AUTOMATION' });
    expect(stopAck.ok).toBe(true);
    expect(stopAck.ack).toMatchObject({ command: 'STOP_AUTOMATION', accepted: true, tabId: 42 });
    expect((stopAck.automation as { state: string; currentAction: string }).state).toBe('IDLE');
  });

  it('background PING checks active tab without swallowing errors and recovers via scripting on START', async () => {
    const bgListeners: RuntimeListener[] = [];
    let injected = false;
    const executeScript = vi.fn(async () => {
      injected = true;
      return [];
    });
    const tabsSendMessage = vi.fn(async (_tabId: number, msg: ExtensionMessage) => {
      if (!injected) {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      }
      if (msg.type === 'PING') {
        return {
          ok: true,
          pong: {
            type: 'PONG',
            version: '1.0.0',
            loadedAt: '2026-12-20T18:00:00Z',
            url: 'https://path.wd1.myworkdayjobs.com/Proofpoint/job/1/apply',
            state: 'IDLE',
          },
        };
      }
      return {
        ok: true,
        ack: { command: 'START_AUTOMATION', accepted: true, message: 'Start accepted.', tabId: 99 },
        automation: { state: 'AUTOMATION_ACTIVE', currentAction: 'Starting automation...' },
      };
    });

    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: { addListener: (fn: RuntimeListener) => bgListeners.push(fn) },
      },
      tabs: {
        onRemoved: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
        query: vi.fn(async () => [
          {
            id: 99,
            url: 'https://path.wd1.myworkdayjobs.com/Proofpoint/job/1/apply',
            active: true,
          },
        ]),
        sendMessage: tabsSendMessage,
      },
      scripting: { executeScript },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
      },
    });

    await import('../../src/background/background');
    const listener = bgListeners[0]!;
    const callBg = (msg: ExtensionMessage) =>
      new Promise<Record<string, unknown>>((resolve) => {
        listener(msg, {}, (resp) => resolve(resp as Record<string, unknown>));
      });

    // Read-only CHECK_TAB_CONNECTION must NOT inject scripts; reports disconnected error clearly.
    const checkDisconnected = await callBg({ type: 'CHECK_TAB_CONNECTION' });
    expect(checkDisconnected.ok).toBe(true);
    expect(checkDisconnected.connection).toMatchObject({
      connected: false,
      tabId: 99,
    });
    expect((checkDisconnected.connection as { error: string }).error).toMatch(/Receiving end/i);
    expect(executeScript).not.toHaveBeenCalled();

    // START_AUTOMATION injects content.js, re-PINGs, and returns acknowledgement + connection.
    const startResult = await callBg({ type: 'START_AUTOMATION' });
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 99 }, files: ['content/content.js'] });
    expect(startResult.ok).toBe(true);
    expect(startResult.connection).toMatchObject({ connected: true, tabId: 99, version: '1.0.0' });
    expect(startResult.ack).toMatchObject({ command: 'START_AUTOMATION', accepted: true });
  });

  it('popup displays connection status, surfaces messaging errors, and registers click handlers immediately', async () => {
    const popupHtml = fs.readFileSync(path.resolve(__dirname, '../../src/popup/popup.html'), 'utf8');
    document.body.innerHTML = popupHtml;

    const sentMessages: ExtensionMessage[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: vi.fn() },
        openOptionsPage: vi.fn(),
        sendMessage: vi.fn(async (msg: ExtensionMessage) => {
          sentMessages.push(msg);
          if (msg.type === 'CHECK_TAB_CONNECTION') {
            return {
              ok: true,
              connection: {
                connected: false,
                tabId: 77,
                url: 'https://path.wd1.myworkdayjobs.com/Proofpoint',
                error: 'Could not establish connection. Receiving end does not exist.',
              },
            };
          }
          if (msg.type === 'GET_AUTOMATION_STATUS') {
            return {
              ok: false,
              error: 'Tab 77 disconnected: Could not establish connection.',
              connection: { connected: false, tabId: 77 },
            };
          }
          if (msg.type === 'PAUSE_AUTOMATION') {
            return {
              ok: false,
              error: 'Tab 77 disconnected: Could not establish connection.',
              connection: { connected: false, tabId: 77 },
            };
          }
          if (msg.type === 'GET_BACKEND_STATUS') {
            return { ok: true, backend: { model_available: true } };
          }
          if (msg.type === 'GET_HISTORY') {
            return { ok: true, history: { applications: [] } };
          }
          return { ok: true };
        }),
      },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
      },
    });

    await import('../../src/popup/popup');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(document.getElementById('tab-connection')?.textContent).toContain('Disconnected (tab 77)');
    const messagingStatus = document.getElementById('messaging-status');
    expect(messagingStatus?.hidden).toBe(false);
    expect(messagingStatus?.textContent).toMatch(/disconnected|could not establish connection/i);

    document.getElementById('pause-btn')?.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sentMessages.some((m) => m.type === 'PAUSE_AUTOMATION')).toBe(true);
    expect(document.getElementById('messaging-status')?.textContent).toMatch(/Tab 77 disconnected/i);
  });

  it('resolves tab URL from PONG when chrome.tabs.query omits tab.url and rejects unauthorized hosts', async () => {
    const bgListeners: RuntimeListener[] = [];
    let currentHost = 'https://example.com/unrelated';
    const tabsSendMessage = vi.fn(async (_tabId: number, msg: ExtensionMessage) => {
      if (msg.type === 'PING') {
        return {
          ok: true,
          pong: {
            type: 'PONG',
            version: '1.0.0',
            loadedAt: '2026-12-20T18:00:00Z',
            url: currentHost,
            state: 'IDLE',
          },
        };
      }
      return {
        ok: true,
        ack: { command: msg.type, accepted: true, message: 'ok', tabId: 55 },
        automation: { state: 'IDLE' },
      };
    });

    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ version: '1.0.0' }),
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: { addListener: (fn: RuntimeListener) => bgListeners.push(fn) },
      },
      tabs: {
        onRemoved: { addListener: vi.fn() },
        onUpdated: { addListener: vi.fn() },
        query: vi.fn(async () => [{ id: 55, active: true }]),
        sendMessage: tabsSendMessage,
      },
      scripting: { executeScript: vi.fn(async () => []) },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
      },
    });

    await import('../../src/background/background');
    const listener = bgListeners[0]!;
    const callBg = (msg: ExtensionMessage) =>
      new Promise<Record<string, unknown>>((resolve) => {
        listener(msg, {}, (resp) => resolve(resp as Record<string, unknown>));
      });

    // Unauthorized site fails cleanly before forwarding START_AUTOMATION
    const blocked = await callBg({ type: 'START_AUTOMATION' });
    expect(blocked.ok).toBe(false);
    expect(String(blocked.error)).toMatch(/not an authorized application page/i);

    // Workday site with omitted tab.url still resolves URL from PONG and succeeds
    currentHost = 'https://path.wd1.myworkdayjobs.com/en-US/Careers/job/123/apply';
    const allowed = await callBg({ type: 'START_AUTOMATION' });
    expect(allowed.ok).toBe(true);
    expect((allowed.connection as { url: string }).url).toBe(currentHost);
  });
});
