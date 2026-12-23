import { detectPlatformInDocument } from '../adapters/registry';
import {
  autofillWorkdayFields,
  autofillWorkdayFirstName,
} from '../adapters/workdayAdapter';
import {
  getAutomationStatus,
  pauseAutomation,
  resumeAutomation,
  startAutomation,
  stopAutomation,
  watchApplicationForm,
} from '../automation/controller';
import { listSessionCorrections } from '../automation/userControl';
import type {
  ExtensionMessage,
  ExtensionMessageResponse,
  PlatformDetectionResult,
} from '../shared/types';

const SPA_DEBOUNCE_MS = 300;
const CONTENT_LOADED_AT = new Date().toISOString();

let lastReportedSignature = '';
let debounceTimer: number | undefined;

function getExtensionVersion(): string {
  try {
    return chrome.runtime.getManifest?.().version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function getDetectionSignature(result: PlatformDetectionResult): string {
  return [
    result.platformId,
    String(result.isSupported),
    String(result.isApplicationPage),
    result.pageType,
    result.url,
    result.reason,
  ].join('|');
}

function runDetection(): PlatformDetectionResult {
  return detectPlatformInDocument(document, window.location.href);
}

function reportDetectionIfChanged(): void {
  const detection = runDetection();
  const signature = getDetectionSignature(detection);

  if (signature === lastReportedSignature) {
    return;
  }

  lastReportedSignature = signature;

  try {
    void chrome.runtime
      .sendMessage({
        type: 'PLATFORM_DETECTION_REPORT',
        detection,
      } satisfies ExtensionMessage)
      .catch(() => {
        // Ignore transient service worker wakeup errors.
      });
  } catch {
    // Ignore when extension context is invalidated.
  }
}

function scheduleDetectionCheck(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  if (debounceTimer !== undefined) {
    window.clearTimeout(debounceTimer);
  }
  debounceTimer = window.setTimeout(() => {
    debounceTimer = undefined;
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      reportDetectionIfChanged();
    }
  }, SPA_DEBOUNCE_MS);
}

function initContentDetection(): void {
  reportDetectionIfChanged();

  window.addEventListener('popstate', scheduleDetectionCheck);
  window.addEventListener('hashchange', scheduleDetectionCheck);

  const root = document.documentElement ?? document.body;
  if (root) {
    const observer = new MutationObserver(() => {
      scheduleDetectionCheck();
    });
    observer.observe(root, { childList: true, subtree: true });
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExtensionMessageResponse) => void,
  ) => {
    try {
      if (message.type === 'PING') {
        sendResponse({
          ok: true,
          pong: {
            type: 'PONG',
            version: getExtensionVersion(),
            loadedAt: CONTENT_LOADED_AT,
            url: window.location.href,
            state: getAutomationStatus().state,
          },
        });
        return false;
      }

      if (message.type === 'DETECT_PLATFORM') {
        const detection = runDetection();
        lastReportedSignature = getDetectionSignature(detection);
        sendResponse({ ok: true, detection });
        return false;
      }

      if (message.type === 'EXECUTE_FIRST_NAME_AUTOFILL') {
        const result = autofillWorkdayFirstName(
          document,
          window.location.href,
          message.firstName,
        );
        sendResponse({ ok: true, result });
        return false;
      }

      if (message.type === 'EXECUTE_WORKDAY_FIELDS_AUTOFILL') {
        const batch = autofillWorkdayFields(
          document,
          window.location.href,
          message.values,
        );
        sendResponse({ ok: true, batch });
        return false;
      }

      if (message.type === 'GET_AUTOMATION_STATUS') {
        sendResponse({ ok: true, automation: getAutomationStatus() });
        return false;
      }

      if (message.type === 'GET_SESSION_CORRECTIONS') {
        sendResponse({ ok: true, corrections: listSessionCorrections() });
        return false;
      }

      if (message.type === 'PAUSE_AUTOMATION') {
        pauseAutomation();
        const automation = getAutomationStatus();
        sendResponse({
          ok: true,
          ack: {
            command: 'PAUSE_AUTOMATION',
            accepted: true,
            message: 'Automation paused.',
            ...(sender.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
          },
          automation,
        });
        return false;
      }

      if (message.type === 'STOP_AUTOMATION') {
        stopAutomation();
        const automation = getAutomationStatus();
        sendResponse({
          ok: true,
          ack: {
            command: 'STOP_AUTOMATION',
            accepted: true,
            message: 'Automation stopped.',
            ...(sender.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
          },
          automation,
        });
        return false;
      }

      if (message.type === 'START_AUTOMATION' || message.type === 'RESUME_AUTOMATION') {
        const alreadyRunning = getAutomationStatus().state !== 'IDLE' &&
          getAutomationStatus().state !== 'PAUSED' &&
          getAutomationStatus().state !== 'COMPLETED' &&
          getAutomationStatus().state !== 'FAILED' &&
          getAutomationStatus().state !== 'WAITING_FOR_LOGIN' &&
          getAutomationStatus().state !== 'WAITING_FOR_RESUME_UPLOAD' &&
          getAutomationStatus().state !== 'WAITING_FOR_PORTAL_RESUME_PROCESSING' &&
          getAutomationStatus().state !== 'WAITING_FOR_FORM_READY' &&
          getAutomationStatus().state !== 'READY_TO_SUBMIT' &&
          getAutomationStatus().state !== 'SCAN_FAILED' &&
          getAutomationStatus().state !== 'VALIDATION_FAILED' &&
          getAutomationStatus().state !== 'CORRECTING';

        if (message.type === 'RESUME_AUTOMATION') {
          resumeAutomation();
        } else {
          void startAutomation({ manual: true }).catch((error: unknown) => {
            console.error('[katomation] startAutomation failed:', error);
          });
        }
        const automation = getAutomationStatus();
        sendResponse({
          ok: true,
          ack: {
            command: message.type,
            accepted: true,
            message: alreadyRunning
              ? 'Automation is already active on this tab.'
              : `${message.type === 'RESUME_AUTOMATION' ? 'Resume' : 'Start'} accepted.`,
            ...(sender.tab?.id !== undefined ? { tabId: sender.tab.id } : {}),
          },
          automation,
        });
        return false;
      }

      return false;
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Content script message error.';
      sendResponse({ ok: false, error: detail });
      return false;
    }
  },
);

const globalState = globalThis as { __katomationContentInitialized?: boolean };
if (!globalState.__katomationContentInitialized) {
  globalState.__katomationContentInitialized = true;
  initContentDetection();
  watchApplicationForm();
}
