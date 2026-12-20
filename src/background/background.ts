import {
  createUnsupportedDetectionResult,
  detectPlatformFromUrl,
} from '../adapters/registry';
import { DEFAULT_USER_PROFILE, STORAGE_KEYS } from '../shared/constants';
import type {
  AutofillFieldKey,
  AutofillFieldResult,
  AutofillStatusCode,
  ExtensionMessage,
  ExtensionMessageResponse,
  PlatformDetectionResult,
  TabDiagnosticInfo,
  WorkdayAutofillBatchResult,
} from '../shared/types';
import {
  getSavedFirstName,
  getWorkdayBasicProfileValues,
  getUserProfile,
} from '../storage/profileStorage';
import {
  backendJson,
  executeBackendRequest,
  isOriginAuthorized,
  pairWithBackend,
} from '../shared/backend';

const RESTRICTED_URL_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'view-source:',
  'devtools://',
  'https://chromewebstore.google.com',
  'https://chrome.google.com/webstore',
] as const;

const tabDetectionCache = new Map<number, PlatformDetectionResult>();
const tabInjectionInFlight = new Map<number, Promise<void>>();

function isRestrictedUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return RESTRICTED_URL_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

async function pairAndMigrate(): Promise<void> {
  await pairWithBackend();
  const profile = await getUserProfile();
  await backendJson('/v1/profile/migrate-extension', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
}

async function pairWithRetry(attempts = 8): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await pairWithBackend();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Unable to pair with the local KAtomation backend.');
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get([
    STORAGE_KEYS.USER_PROFILE,
    STORAGE_KEYS.APPLICATION_ANSWERS,
  ]);
  if (!existing[STORAGE_KEYS.USER_PROFILE]) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.USER_PROFILE]: { ...DEFAULT_USER_PROFILE },
    });
  }
  if (!existing[STORAGE_KEYS.APPLICATION_ANSWERS]) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.APPLICATION_ANSWERS]: [],
    });
  }
  try {
    await pairAndMigrate();
  } catch {
    // Backend may not be running yet.
  }
});

chrome.runtime.onStartup.addListener(() => {
  void pairWithRetry().catch(() => {
    // Backend may not be running yet.
  });
});

void pairWithRetry().catch(() => {
  // Service worker woke before the backend was available.
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabDetectionCache.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    tabDetectionCache.delete(tabId);
  }
});

async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const normalLastFocused = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
    windowType: 'normal',
  });
  const candidate =
    normalLastFocused[0] ??
    (await chrome.tabs.query({ active: true, currentWindow: true, windowType: 'normal' }))[0] ??
    (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0] ??
    (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

  if (candidate && (!candidate.url || !candidate.url.toLowerCase().startsWith('chrome-extension://'))) {
    return candidate;
  }

  const allActive = await chrome.tabs.query({ active: true, windowType: 'normal' });
  const webTab = allActive.find(
    (tab) => !tab.url || !tab.url.toLowerCase().startsWith('chrome-extension://'),
  );
  return webTab ?? candidate;
}

function getExtensionVersion(): string {
  try {
    return chrome.runtime.getManifest?.().version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  return fallback;
}

async function pingTab(tab: chrome.tabs.Tab): Promise<TabDiagnosticInfo> {
  const tabId = tab.id;
  const tabUrl = tab.url ?? '';
  if (tabId === undefined) {
    return { connected: false, url: tabUrl, error: 'Active tab has no numeric tabId.' };
  }
  if (tabUrl && isRestrictedUrl(tabUrl)) {
    return {
      connected: false,
      tabId,
      url: tabUrl,
      error: `Restricted page (${tabUrl.split('/')[0]}). Navigate to a job application tab.`,
    };
  }

  try {
    const response = (await chrome.tabs.sendMessage(tabId, {
      type: 'PING',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;

    if (chrome.runtime?.lastError?.message) {
      return {
        connected: false,
        tabId,
        url: tabUrl,
        error: chrome.runtime.lastError.message,
      };
    }

    if (response?.ok && 'pong' in response) {
      const expectedVersion = getExtensionVersion();
      if (response.pong.version !== expectedVersion) {
        return {
          connected: false,
          tabId,
          url: response.pong.url || tabUrl,
          version: response.pong.version,
          loadedAt: response.pong.loadedAt,
          state: response.pong.state,
          error: `Stale content script build in tab (loaded v${response.pong.version}, extension v${expectedVersion}). Refresh the page.`,
        };
      }
      return {
        connected: true,
        tabId,
        url: response.pong.url || tabUrl,
        version: response.pong.version,
        loadedAt: response.pong.loadedAt,
        state: response.pong.state,
      };
    }

    return {
      connected: false,
      tabId,
      url: tabUrl,
      error: 'Content script returned an invalid PING response.',
    };
  } catch (error) {
    return {
      connected: false,
      tabId,
      url: tabUrl,
      error: formatErrorMessage(error, 'Could not reach content script in active tab.'),
    };
  }
}

async function isAuthorizedTabUrl(rawUrl: string): Promise<boolean> {
  if (!rawUrl || isRestrictedUrl(rawUrl) || !/^https?:\/\//i.test(rawUrl)) {
    return false;
  }
  try {
    const origin = new URL(rawUrl).origin;
    return await isOriginAuthorized(origin);
  } catch {
    return false;
  }
}

async function injectContentScriptOnce(tabId: number): Promise<void> {
  const existing = tabInjectionInFlight.get(tabId);
  if (existing) {
    return existing;
  }
  const job = (async () => {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/content.js'],
    });
  })().finally(() => {
    tabInjectionInFlight.delete(tabId);
  });
  tabInjectionInFlight.set(tabId, job);
  return job;
}

async function checkActiveTabConnection(): Promise<ExtensionMessageResponse> {
  const tab = await getActiveTab();
  if (!tab || tab.id === undefined) {
    return {
      ok: true,
      connection: { connected: false, error: 'No active browser tab found.' },
    };
  }
  const connection = await pingTab(tab);
  return { ok: true, connection };
}

async function forwardTabAutomationCommand(
  message: Extract<
    ExtensionMessage,
    {
      type:
        | 'GET_AUTOMATION_STATUS'
        | 'GET_SESSION_CORRECTIONS'
        | 'PAUSE_AUTOMATION'
        | 'STOP_AUTOMATION'
        | 'START_AUTOMATION'
        | 'RESUME_AUTOMATION';
    }
  >,
): Promise<ExtensionMessageResponse> {
  const tab = await getActiveTab();
  if (!tab || tab.id === undefined) {
    return {
      ok: false,
      error: 'No active browser tab found.',
      connection: { connected: false, error: 'No active browser tab found.' },
    };
  }

  const initialUrl = tab.url ?? '';
  if (initialUrl && isRestrictedUrl(initialUrl)) {
    const err = `Restricted page (${initialUrl.split('/')[0]}). Switch to an application tab.`;
    return {
      ok: false,
      error: err,
      connection: { connected: false, tabId: tab.id, url: initialUrl, error: err },
    };
  }

  const isControlCommand =
    message.type === 'START_AUTOMATION' ||
    message.type === 'RESUME_AUTOMATION' ||
    message.type === 'PAUSE_AUTOMATION' ||
    message.type === 'STOP_AUTOMATION';

  if (isControlCommand && initialUrl && !(await isAuthorizedTabUrl(initialUrl))) {
    const err = `Active tab (${new URL(initialUrl).hostname}) is not an authorized application page.`;
    return {
      ok: false,
      error: err,
      connection: { connected: false, tabId: tab.id, url: initialUrl, error: err },
    };
  }

  let connection = await pingTab(tab);
  const canRecoverByInjection =
    !connection.connected &&
    isControlCommand &&
    (!initialUrl || /^https?:\/\//i.test(initialUrl));

  if (canRecoverByInjection && typeof chrome.scripting?.executeScript === 'function') {
    try {
      await injectContentScriptOnce(tab.id);
      connection = await pingTab(tab);
    } catch (injectError) {
      const detail = formatErrorMessage(injectError, 'Failed to inject content script into active tab.');
      return {
        ok: false,
        error: `Content script unreachable on tab ${tab.id}${initialUrl ? ` (${initialUrl})` : ''}: ${detail}`,
        connection: { ...connection, error: detail },
      };
    }
  }

  if (!connection.connected) {
    const detail = connection.error || 'Content script is not connected to the active tab.';
    return {
      ok: false,
      error: `Tab ${tab.id} disconnected: ${detail}`,
      connection,
    };
  }

  const resolvedUrl = connection.url || initialUrl;
  if (isControlCommand && resolvedUrl && !(await isAuthorizedTabUrl(resolvedUrl))) {
    const err = `Active tab (${new URL(resolvedUrl).hostname}) is not an authorized application page.`;
    return {
      ok: false,
      error: err,
      connection: { ...connection, connected: false, error: err },
    };
  }

  try {
    const response = (await chrome.tabs.sendMessage(tab.id, message)) as
      | ExtensionMessageResponse
      | undefined;
    if (chrome.runtime?.lastError?.message) {
      const detail = chrome.runtime.lastError.message;
      return {
        ok: false,
        error: detail,
        connection: { ...connection, connected: false, error: detail },
      };
    }
    if (!response) {
      return {
        ok: false,
        error: `No acknowledgement from content script on tab ${tab.id} for ${message.type}.`,
        connection: { ...connection, connected: false, error: 'No response from content script.' },
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        error: 'error' in response ? response.error : `Command ${message.type} rejected.`,
        connection,
      };
    }
    if (isControlCommand && (!('ack' in response) || !response.ack?.accepted)) {
      return {
        ok: false,
        error: `Command ${message.type} did not return a valid acknowledgement from tab ${tab.id}.`,
        connection,
      };
    }
    if ('automation' in response) {
      return {
        ...response,
        connection,
      };
    }
    return {
      ok: false,
      error: `Unexpected response payload from content script for ${message.type}.`,
      connection,
    };
  } catch (error) {
    const detail = formatErrorMessage(error, `Failed to deliver ${message.type} to tab ${tab.id}.`);
    return {
      ok: false,
      error: detail,
      connection: { ...connection, connected: false, error: detail },
    };
  }
}

async function resolveActiveTabPlatform(): Promise<ExtensionMessageResponse> {
  const activeTab = await getActiveTab();

  if (!activeTab || activeTab.id === undefined) {
    return {
      ok: true,
      detection: createUnsupportedDetectionResult('', 'No active browser tab found.'),
    };
  }

  const tabUrl = activeTab.url ?? '';

  if (tabUrl && isRestrictedUrl(tabUrl)) {
    return {
      ok: true,
      detection: createUnsupportedDetectionResult(
        tabUrl,
        'Restricted browser page. ATS detection is not available on Chrome internal or Web Store pages.',
      ),
    };
  }

  try {
    const response = (await chrome.tabs.sendMessage(activeTab.id, {
      type: 'DETECT_PLATFORM',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;

    if (response?.ok && 'detection' in response) {
      tabDetectionCache.set(activeTab.id, response.detection);
      return response;
    }
  } catch {
    // Content script is unavailable on unsupported origins or un-reloaded tabs.
  }

  const cached = tabDetectionCache.get(activeTab.id);
  if (cached && (!tabUrl || cached.url === tabUrl)) {
    return { ok: true, detection: cached };
  }

  if (tabUrl) {
    const urlDetection = detectPlatformFromUrl(tabUrl);
    tabDetectionCache.set(activeTab.id, urlDetection);
    return { ok: true, detection: urlDetection };
  }

  return {
    ok: true,
    detection: createUnsupportedDetectionResult(
      '',
      'Page URL is unavailable for this tab. Navigate to a supported recruitment page.',
    ),
  };
}

function autofillResultResponse(result: AutofillFieldResult): ExtensionMessageResponse {
  return { ok: true, result };
}

function createBatchForAllFields(
  status: AutofillStatusCode,
  message: string,
): WorkdayAutofillBatchResult {
  const fields: Array<{ field: AutofillFieldKey; label: string }> = [
    { field: 'firstName', label: 'First Name' },
    { field: 'lastName', label: 'Last Name' },
    { field: 'email', label: 'Email' },
  ];

  return {
    ok: false,
    results: fields.map(({ field, label }) => ({
      ok: false,
      status,
      field,
      label,
      message,
    })),
  };
}

function autofillBatchResponse(batch: WorkdayAutofillBatchResult): ExtensionMessageResponse {
  return { ok: true, batch };
}

async function handleWorkdayFieldsAutofill(): Promise<ExtensionMessageResponse> {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return autofillBatchResponse(createBatchForAllFields('failed', 'No active browser tab found.'));
  }

  const platformStatus = await resolveActiveTabPlatform();
  if (!platformStatus.ok || !('detection' in platformStatus)) {
    return autofillBatchResponse(
      createBatchForAllFields('failed', 'Unable to verify current page platform.'),
    );
  }

  const { detection } = platformStatus;
  if (
    detection.platformId !== 'workday' ||
    !detection.isSupported ||
    !detection.isApplicationPage
  ) {
    return autofillBatchResponse(
      createBatchForAllFields('unsupported_page', 'Unsupported page.'),
    );
  }

  const profileLookup = await getWorkdayBasicProfileValues();
  if (!profileLookup.ok) {
    const labelMessage =
      profileLookup.status === 'missing_profile'
        ? 'Missing from profile.'
        : profileLookup.message;
    return autofillBatchResponse(
      createBatchForAllFields(profileLookup.status, labelMessage),
    );
  }

  try {
    const response = (await chrome.tabs.sendMessage(activeTab.id, {
      type: 'EXECUTE_WORKDAY_FIELDS_AUTOFILL',
      values: profileLookup.values,
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;

    if (response?.ok && 'batch' in response) {
      return response;
    }

    return autofillBatchResponse(createBatchForAllFields('failed', 'Autofill failed.'));
  } catch {
    return autofillBatchResponse(
      createBatchForAllFields('failed', 'Autofill failed. Reload the Workday tab and try again.'),
    );
  }
}

async function handleWorkdayFirstNameAutofill(): Promise<ExtensionMessageResponse> {
  const activeTab = await getActiveTab();
  if (!activeTab || activeTab.id === undefined) {
    return autofillResultResponse({
      ok: false,
      status: 'failed',
      field: 'firstName',
      message: 'No active browser tab found.',
    });
  }

  const platformStatus = await resolveActiveTabPlatform();
  if (!platformStatus.ok || !('detection' in platformStatus)) {
    return autofillResultResponse({
      ok: false,
      status: 'failed',
      field: 'firstName',
      message: 'Unable to verify current page platform.',
    });
  }

  const { detection } = platformStatus;
  if (
    detection.platformId !== 'workday' ||
    !detection.isSupported ||
    !detection.isApplicationPage
  ) {
    return autofillResultResponse({
      ok: false,
      status: 'unsupported_page',
      field: 'firstName',
      message: 'Autofill is only supported on Workday application pages.',
    });
  }

  const firstNameLookup = await getSavedFirstName();
  if (!firstNameLookup.ok) {
    return autofillResultResponse({
      ok: false,
      status: firstNameLookup.status,
      field: 'firstName',
      message: firstNameLookup.message,
    });
  }

  try {
    const response = (await chrome.tabs.sendMessage(activeTab.id, {
      type: 'EXECUTE_FIRST_NAME_AUTOFILL',
      firstName: firstNameLookup.firstName,
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;

    if (response?.ok && 'result' in response) {
      return response;
    }

    return autofillResultResponse({
      ok: false,
      status: 'failed',
      field: 'firstName',
      message: 'Autofill failed.',
    });
  } catch {
    return autofillResultResponse({
      ok: false,
      status: 'failed',
      field: 'firstName',
      message: 'Autofill failed. Reload the Workday tab and try again.',
    });
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExtensionMessageResponse) => void,
  ) => {
    if (message.type === 'PLATFORM_DETECTION_REPORT') {
      if (sender.tab?.id !== undefined) {
        tabDetectionCache.set(sender.tab.id, message.detection);
      }
      sendResponse({ ok: true, detection: message.detection });
      return false;
    }

    if (message.type === 'GET_PLATFORM_STATUS') {
      void resolveActiveTabPlatform()
        .then(sendResponse)
        .catch((error: unknown) => {
          const messageText = error instanceof Error ? error.message : 'Unable to detect platform';
          sendResponse({ ok: false, error: messageText });
        });
      return true;
    }

    if (message.type === 'AUTOFILL_WORKDAY_FIRST_NAME') {
      void handleWorkdayFirstNameAutofill()
        .then(sendResponse)
        .catch((error: unknown) => {
          const messageText = error instanceof Error ? error.message : 'Autofill failed.';
          sendResponse(
            autofillResultResponse({
              ok: false,
              status: 'failed',
              field: 'firstName',
              message: messageText,
            }),
          );
        });
      return true;
    }

    if (message.type === 'AUTOFILL_WORKDAY_FIELDS') {
      void handleWorkdayFieldsAutofill()
        .then(sendResponse)
        .catch((error: unknown) => {
          const messageText = error instanceof Error ? error.message : 'Autofill failed.';
          sendResponse(autofillBatchResponse(createBatchForAllFields('failed', messageText)));
        });
      return true;
    }

    if (message.type === 'AUTOMATION_STATUS') {
      sendResponse({ ok: true, automation: message.status });
      return false;
    }

    if (message.type === 'BACKEND_REQUEST') {
      void executeBackendRequest(message)
        .then((result) => sendResponse(result))
        .catch((error: unknown) => {
          sendResponse({
            ok: false,
            requestId: message.requestId,
            status: 0,
            body: '',
            error: error instanceof Error ? error.message : 'Application API request failed',
          });
        });
      return true;
    }

    if (message.type === 'ENSURE_PAIRED') {
      void pairWithRetry()
        .then((token) => sendResponse({ ok: true, token }))
        .catch((error: unknown) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'Unable to pair with the local backend',
          });
        });
      return true;
    }

    if (message.type === 'GET_BACKEND_STATUS') {
      void backendJson('/v1/status')
        .then((backend) => sendResponse({ ok: true, backend }))
        .catch((error: unknown) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'Backend unavailable',
          });
        });
      return true;
    }

    if (message.type === 'GET_HISTORY') {
      void backendJson('/v1/history')
        .then((history) => sendResponse({ ok: true, history }))
        .catch((error: unknown) => {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'History unavailable',
          });
        });
      return true;
    }

    if (message.type === 'CHECK_TAB_CONNECTION') {
      void checkActiveTabConnection()
        .then(sendResponse)
        .catch((error: unknown) => {
          const messageText = formatErrorMessage(error, 'Failed to check active tab connection.');
          sendResponse({
            ok: false,
            error: messageText,
            connection: { connected: false, error: messageText },
          });
        });
      return true;
    }

    if (
      message.type === 'GET_AUTOMATION_STATUS' ||
      message.type === 'GET_SESSION_CORRECTIONS' ||
      message.type === 'PAUSE_AUTOMATION' ||
      message.type === 'STOP_AUTOMATION' ||
      message.type === 'START_AUTOMATION' ||
      message.type === 'RESUME_AUTOMATION'
    ) {
      void forwardTabAutomationCommand(message)
        .then(sendResponse)
        .catch((error: unknown) => {
          const messageText = formatErrorMessage(error, 'Unable to reach the application tab');
          sendResponse({
            ok: false,
            error: messageText,
            connection: { connected: false, error: messageText },
          });
        });
      return true;
    }

    return false;
  },
);
