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

function isExtensionPage(): boolean {
  return typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
}

export async function ensurePaired(): Promise<string> {
  const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
  const existing = stored[TOKEN_STORAGE_KEY];
  if (typeof existing === 'string' && existing.trim()) {
    return existing.trim();
  }
  if (isExtensionPage()) {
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

export async function pairWithBackend(): Promise<string> {
  const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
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

export async function backendFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getBackendToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  return fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
}

export async function backendJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await backendFetch(path, init);
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Backend ${path} failed: ${response.status} ${detail}`);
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
