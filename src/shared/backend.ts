export const BACKEND_BASE = 'http://127.0.0.1:8765';
export const TOKEN_STORAGE_KEY = 'katomation_backend_token';
export const AUTOMATION_PREFS_KEY = 'katomation_automation_prefs';
export const SESSION_STORAGE_KEY = 'katomation_session';
export const AUTHORIZED_ORIGINS_KEY = 'katomation_authorized_origins';

export interface AutomationPrefs {
  automaticApplication: boolean;
  automaticSubmission: boolean;
}

export const DEFAULT_AUTOMATION_PREFS: AutomationPrefs = {
  automaticApplication: true,
  automaticSubmission: false,
};

export interface BackendProxyRequest {
  type: 'BACKEND_REQUEST';
  requestId: string;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface BackendProxyResponse {
  ok: boolean;
  requestId: string;
  status: number;
  body: string;
  error?: string;
}

function isExtensionContext(): boolean {
  return typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function logStage(stage: string, details: Record<string, unknown>): void {
  console.info('[katomation]', { stage, ...details });
}

export async function ensurePaired(): Promise<string> {
  const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
  const existing = stored[TOKEN_STORAGE_KEY];
  if (typeof existing === 'string' && existing.trim()) {
    return existing.trim();
  }
  if (isExtensionContext()) {
    return pairWithBackend();
  }
  const response = (await chrome.runtime.sendMessage({ type: 'ENSURE_PAIRED' })) as
    | { ok: true; token: string }
    | { ok: false; error: string }
    | undefined;
  if (response && 'token' in response && response.ok && response.token) {
    return response.token;
  }
  throw new Error(response && 'error' in response ? response.error : 'Unable to pair with the local KAtomation backend.');
}

export async function getBackendToken(): Promise<string> {
  return ensurePaired();
}

function isAllowedBackendPath(path: string): boolean {
  return path.startsWith('/v1/') && !path.includes('://') && !path.includes('..');
}

export async function pairWithBackend(): Promise<string> {
  if (!isExtensionContext()) {
    throw new Error('Pairing must run in the extension service worker.');
  }
  const requestId = createRequestId();
  logStage('pair_start', { requestId, context: 'extension' });
  const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  logStage('pair_finish', { requestId, status: response.status });
  if (!response.ok) {
    throw new Error('Unable to pair with the local KAtomation backend.');
  }
  const payload = (await response.json()) as { token?: string };
  if (!payload.token) {
    throw new Error('Backend pairing response did not include a token.');
  }
  await chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: payload.token });
  return payload.token;
}

function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'authorization') {
      record[key] = value;
    }
  });
  return record;
}

async function proxyBackendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const requestId = createRequestId();
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  logStage('content_proxy_start', {
    requestId,
    path,
    method,
    context: 'content_script',
    pageOrigin: typeof location !== 'undefined' ? location.origin : '',
  });
  const proxyMessage: BackendProxyRequest = {
    type: 'BACKEND_REQUEST',
    requestId,
    path,
    method,
    headers: headersToRecord(headers),
  };
  if (typeof init.body === 'string') {
    proxyMessage.body = init.body;
  }
  const proxied = (await chrome.runtime.sendMessage(proxyMessage)) as BackendProxyResponse | undefined;
  if (!proxied) {
    logStage('content_proxy_finish', { requestId, path, status: 0, error: 'No background response' });
    throw new Error('Application API proxy returned no response.');
  }
  logStage('content_proxy_finish', {
    requestId,
    path,
    status: proxied.status,
    error: proxied.error || '',
  });
  if (proxied.error && proxied.status === 0) {
    throw new Error(proxied.error);
  }
  return new Response(proxied.body, {
    status: proxied.status || 502,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function executeBackendRequest(message: BackendProxyRequest): Promise<BackendProxyResponse> {
  const requestId = message.requestId || createRequestId();
  const method = (message.method || 'GET').toUpperCase();
  if (!isAllowedBackendPath(message.path)) {
    logStage('background_fetch_finish', {
      requestId,
      path: message.path,
      status: 0,
      error: 'Rejected backend path',
    });
    return {
      ok: false,
      requestId,
      status: 0,
      body: '',
      error: 'Rejected backend path',
    };
  }
  try {
    const token = await getBackendToken();
    const headers = new Headers(message.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    logStage('background_fetch_start', {
      requestId,
      path: message.path,
      method,
      context: 'service_worker',
    });
    const requestInit: RequestInit = { method, headers };
    if (typeof message.body === 'string') {
      requestInit.body = message.body;
    }
    const response = await fetch(`${BACKEND_BASE}${message.path}`, requestInit);
    const body = await response.text();
    logStage('background_fetch_finish', {
      requestId,
      path: message.path,
      status: response.status,
    });
    return {
      ok: response.ok,
      requestId,
      status: response.status,
      body,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Application API request failed';
    logStage('background_fetch_finish', {
      requestId,
      path: message.path,
      status: 0,
      error: detail,
    });
    return {
      ok: false,
      requestId,
      status: 0,
      body: '',
      error: detail,
    };
  }
}

export async function backendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!isExtensionContext()) {
    return proxyBackendFetch(path, init);
  }
  const requestId = createRequestId();
  const token = await getBackendToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  logStage('extension_fetch_start', {
    requestId,
    path,
    method: (init.method || 'GET').toUpperCase(),
    context: 'extension',
  });
  let response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
  if (response.status === 401) {
    await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
    const refreshed = await pairWithBackend();
    headers.set('Authorization', `Bearer ${refreshed}`);
    response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
  }
  logStage('extension_fetch_finish', { requestId, path, status: response.status });
  return response;
}

export async function backendJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await backendFetch(path, init);
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Application API ${path} failed: ${response.status} ${detail}`);
  }
  return (await response.json()) as T;
}

export async function getAutomationPrefs(): Promise<AutomationPrefs> {
  const stored = await chrome.storage.local.get(AUTOMATION_PREFS_KEY);
  const raw = stored[AUTOMATION_PREFS_KEY] as Partial<AutomationPrefs> | undefined;
  let backendApplication = DEFAULT_AUTOMATION_PREFS.automaticApplication;
  let backendSubmission = DEFAULT_AUTOMATION_PREFS.automaticSubmission;
  try {
    const status = await backendJson<{
      automatic_application?: boolean;
      automatic_submission?: boolean;
    }>('/v1/status');
    if (typeof status.automatic_application === 'boolean') {
      backendApplication = status.automatic_application;
    }
    if (typeof status.automatic_submission === 'boolean') {
      backendSubmission = status.automatic_submission;
    }
  } catch {
    // Keep local defaults if the backend is unavailable.
  }
  return {
    automaticApplication: raw?.automaticApplication ?? backendApplication,
    automaticSubmission: raw?.automaticSubmission ?? backendSubmission,
  };
}

export async function saveAutomationPrefs(prefs: AutomationPrefs): Promise<void> {
  await chrome.storage.local.set({ [AUTOMATION_PREFS_KEY]: prefs });
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

function isKnownApplicationHost(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return (
      host.endsWith('myworkdayjobs.com') ||
      host.endsWith('myworkday.com') ||
      host.endsWith('greenhouse.io') ||
      host.endsWith('lever.co') ||
      host.endsWith('ashbyhq.com') ||
      host.endsWith('smartrecruiters.com') ||
      host.endsWith('icims.com') ||
      host.endsWith('taleo.net') ||
      host.endsWith('successfactors.com')
    );
  } catch {
    return false;
  }
}

export async function getAuthorizedOrigins(): Promise<string[]> {
  const stored = await chrome.storage.local.get(AUTHORIZED_ORIGINS_KEY);
  const raw = stored[AUTHORIZED_ORIGINS_KEY];
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
}

export async function authorizeOrigin(origin: string): Promise<void> {
  const current = await getAuthorizedOrigins();
  if (!current.includes(origin)) {
    await chrome.storage.local.set({ [AUTHORIZED_ORIGINS_KEY]: [...current, origin] });
  }
}

export async function isOriginAuthorized(origin: string): Promise<boolean> {
  if (isLoopbackOrigin(origin) || isKnownApplicationHost(origin)) {
    return true;
  }
  const authorized = await getAuthorizedOrigins();
  return authorized.includes(origin);
}
