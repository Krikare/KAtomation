import type { AutomationStatus } from '../shared/automationTypes';
import { DEFAULT_AUTOMATION_STATUS } from '../shared/automationTypes';
import {
  backendJson,
  getAutomationPrefs,
  saveAutomationPrefs,
} from '../shared/backend';
import type {
  ExtensionMessage,
  ExtensionMessageResponse,
  TabDiagnosticInfo,
} from '../shared/types';

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = value;
  }
}

function setMessagingStatus(
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
): void {
  const el = document.getElementById('messaging-status');
  if (!el) {
    return;
  }
  const trimmed = message.trim();
  if (!trimmed) {
    el.textContent = '';
    el.hidden = true;
    el.className = 'messaging-status';
    return;
  }
  el.textContent = trimmed;
  el.hidden = false;
  el.className = `messaging-status messaging-status--${tone}`;
}

function renderTabConnection(connection?: TabDiagnosticInfo): void {
  const el = document.getElementById('tab-connection');
  if (!el) {
    return;
  }
  if (!connection) {
    el.textContent = 'Unknown';
    el.removeAttribute('title');
    return;
  }
  if (connection.connected) {
    const tabPart = connection.tabId !== undefined ? `tab ${connection.tabId}` : 'active';
    const verPart = connection.version ? `v${connection.version}` : 'connected';
    el.textContent = `Connected (${tabPart} · ${verPart})`;
    el.title = [connection.url, connection.loadedAt ? `Loaded ${connection.loadedAt}` : '']
      .filter(Boolean)
      .join(' | ');
    return;
  }
  el.textContent =
    connection.tabId !== undefined ? `Disconnected (tab ${connection.tabId})` : 'Disconnected';
  el.title = connection.error || connection.url || 'Content script is not connected.';
}

function executionLabel(status: AutomationStatus): string {
  switch (status.state) {
    case 'WAITING_FOR_FORM_READY':
      return 'Waiting for form';
    case 'WAITING_FOR_RESUME_UPLOAD':
    case 'WAITING_FOR_CV':
    case 'WAITING_FOR_PORTAL_RESUME_PROCESSING':
    case 'RESUME_UPLOAD_IN_PROGRESS':
      return 'Waiting for CV';
    case 'SCANNING_FIELDS':
      return 'Scanning';
    case 'FILLING_FIELDS':
    case 'RESOLVING_ANSWERS':
      return 'Filling';
    case 'VALIDATING_FIELDS':
    case 'RESOLVING_ERRORS':
      return 'Validating';
    case 'NAVIGATING':
      return 'Navigating';
    case 'PAUSED':
      return 'Paused';
    case 'FAILED':
    case 'SCAN_FAILED':
    case 'VALIDATION_FAILED':
      return 'Failed';
    case 'REVIEWING':
    case 'CORRECTING':
      return 'Reviewing';
    case 'READY_TO_SUBMIT':
      return 'Ready to submit';
    default:
      return status.currentAction || status.state;
  }
}

function renderAutomation(status: AutomationStatus): void {
  setText('employer', status.company || '—');
  setText('job-title', status.jobTitle || '—');
  setText('field-counts', `${status.completedFields} / ${status.detectedFields}`);
  setText('workflow-stage', status.workflowStage || '—');
  setText('current-action', executionLabel(status));
  setText('state-label', status.lastError || `State: ${status.state}`);
  const messaging = document.getElementById('messaging-status');
  const staleAck = /accepted|acknowledged/i.test(messaging?.textContent || '');
  if (['PAUSED', 'FAILED', 'SCAN_FAILED', 'VALIDATION_FAILED'].includes(status.state)) {
    setMessagingStatus(status.blockingReason || status.lastError || status.currentAction || status.state, 'error');
  } else if (status.state === 'WAITING_FOR_FORM_READY' || status.state === 'WAITING_FOR_RESUME_UPLOAD') {
    setMessagingStatus(status.currentAction || executionLabel(status), 'info');
  } else if (staleAck) {
    setMessagingStatus(executionLabel(status), 'info');
  }
  const blocking = document.getElementById('blocking-reason');
  if (blocking) {
    const reason = status.blockingReason || '';
    blocking.textContent = reason ? `Blocked: ${reason}` : '';
    blocking.hidden = !reason;
  }
  const apiFailed = /application api|failed to fetch|proxy/i.test(`${status.currentAction} ${status.lastError}`);
  if (apiFailed) {
    setText('application-api-status', 'Failed');
  } else if (status.backendConnected || status.detectedFields > 0) {
    setText('application-api-status', 'Ready');
  } else {
    setText('application-api-status', 'Idle');
  }
  const bar = document.getElementById('progress-bar');
  if (bar) {
    bar.style.width = `${Math.max(0, Math.min(100, status.progress))}%`;
  }
}

async function refreshBackend(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_BACKEND_STATUS',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse;
    if (response.ok && 'backend' in response) {
      const backend = response.backend as { model_available?: boolean };
      setText('backend-status', 'Connected');
      setText('model-status', backend.model_available ? 'Available' : 'Missing');
      return;
    }
  } catch {
    // Fall through to disconnected state.
  }
  setText('backend-status', 'Disconnected');
  setText('model-status', 'Unavailable');
}

async function refreshTabConnection(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'CHECK_TAB_CONNECTION',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;
    if (response?.ok && 'connection' in response) {
      renderTabConnection(response.connection);
      if (!response.connection.connected && response.connection.error) {
        setMessagingStatus(response.connection.error, 'error');
      }
      return;
    }
    const err =
      response && !response.ok && 'error' in response
        ? response.error
        : 'Tab connection check failed.';
    renderTabConnection({ connected: false, error: err });
    setMessagingStatus(err, 'error');
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unable to check active tab connection.';
    renderTabConnection({ connected: false, error: detail });
    setMessagingStatus(detail, 'error');
  }
}

async function refreshAutomation(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_AUTOMATION_STATUS',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;
    if (response && 'connection' in response && response.connection) {
      renderTabConnection(response.connection);
    }
    if (response?.ok && 'automation' in response) {
      renderAutomation(response.automation as AutomationStatus);
      return;
    }
    const err =
      response && !response.ok && 'error' in response
        ? response.error
        : 'Unable to read automation status from the active tab.';
    renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: err, currentAction: 'Tab unreachable' });
    setMessagingStatus(err, 'error');
    return;
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : 'Extension background worker did not respond.';
    renderTabConnection({ connected: false, error: detail });
    renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: detail, currentAction: 'Messaging error' });
    setMessagingStatus(detail, 'error');
  }
}

async function refreshHistory(): Promise<void> {
  const list = document.getElementById('history-list');
  if (!list) {
    return;
  }
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_HISTORY',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse;
    if (response.ok && 'history' in response) {
      const payload = response.history as { applications?: Array<Record<string, string>> };
      const apps = payload.applications ?? [];
      if (apps.length === 0) {
        list.textContent = 'No applications recorded yet.';
        return;
      }
      list.replaceChildren();
      for (const app of apps.slice(0, 6)) {
        const row = document.createElement('div');
        row.className = 'history-row';
        row.textContent = `${app.company_name || 'Unknown'} — ${app.job_title || 'Role'} (${app.status})`;
        list.appendChild(row);
      }
      return;
    }
  } catch {
    // Ignore history errors in the popup.
  }
  list.textContent = 'History unavailable until the backend is running.';
}

async function sendTabCommand(
  type: 'PAUSE_AUTOMATION' | 'STOP_AUTOMATION' | 'START_AUTOMATION' | 'RESUME_AUTOMATION',
): Promise<boolean> {
  try {
    const response = (await chrome.runtime.sendMessage({ type } satisfies ExtensionMessage)) as
      | ExtensionMessageResponse
      | undefined;

    if (!response) {
      const detail = `No response from background service worker for ${type}.`;
      setMessagingStatus(detail, 'error');
      return false;
    }

    if ('connection' in response && response.connection) {
      renderTabConnection(response.connection);
    }

    if (!response.ok) {
      const detail = 'error' in response ? response.error : `Command ${type} failed.`;
      setMessagingStatus(detail, 'error');
      renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: detail, currentAction: 'Command failed' });
      return false;
    }

    if ('automation' in response) {
      renderAutomation(response.automation as AutomationStatus);
    }
    await refreshAutomation();
    const latest = (await chrome.runtime.sendMessage({
      type: 'GET_AUTOMATION_STATUS',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;
    const automation = latest && 'automation' in latest ? (latest.automation as AutomationStatus) : undefined;
    if (automation && ['PAUSED', 'FAILED', 'SCAN_FAILED', 'VALIDATION_FAILED'].includes(automation.state)) {
      setMessagingStatus(automation.blockingReason || automation.lastError || automation.currentAction, 'error');
    } else if ('ack' in response && response.ack) {
      setMessagingStatus(response.ack.message, 'info');
    } else {
      setMessagingStatus(`${type} acknowledged.`, 'info');
    }
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : `Failed to send ${type}.`;
    renderTabConnection({ connected: false, error: detail });
    setMessagingStatus(detail, 'error');
    return false;
  }
}

async function initPopup(): Promise<void> {
  document.getElementById('start-btn')?.addEventListener('click', () => {
    void (async () => {
      const started = await sendTabCommand('START_AUTOMATION');
      if (!started) {
        return;
      }
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        await refreshAutomation();
      }
    })();
  });
  document.getElementById('pause-btn')?.addEventListener('click', () => {
    void sendTabCommand('PAUSE_AUTOMATION');
  });
  document.getElementById('stop-btn')?.addEventListener('click', () => {
    void sendTabCommand('STOP_AUTOMATION');
  });
  document.getElementById('settings-btn')?.addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });

  chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
    if (message.type === 'AUTOMATION_STATUS' && message.status) {
      const next = message.status as AutomationStatus;
      renderAutomation(next);
    }
  });

  const prefs = await getAutomationPrefs();
  const autoApp = document.getElementById('auto-app') as HTMLInputElement | null;
  const autoSubmit = document.getElementById('auto-submit') as HTMLInputElement | null;
  if (autoApp) {
    autoApp.checked = prefs.automaticApplication;
    autoApp.addEventListener('change', () => {
      void saveAutomationPrefs({
        automaticApplication: autoApp.checked,
        automaticSubmission: autoSubmit?.checked ?? false,
      });
    });
  }
  if (autoSubmit) {
    autoSubmit.checked = prefs.automaticSubmission;
    autoSubmit.addEventListener('change', () => {
      void saveAutomationPrefs({
        automaticApplication: autoApp?.checked ?? true,
        automaticSubmission: autoSubmit.checked,
      });
    });
  }

  await Promise.all([
    refreshBackend(),
    refreshTabConnection(),
    refreshAutomation(),
    refreshHistory(),
    refreshCorrections(),
  ]);
}

async function refreshCorrections(): Promise<void> {
  const list = document.getElementById('correction-list');
  if (!list) {
    return;
  }
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_SESSION_CORRECTIONS',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse | undefined;
    const corrections = response && 'corrections' in response ? response.corrections : [];
    if (!corrections.length) {
      list.textContent = 'No manual corrections yet.';
      return;
    }
    list.replaceChildren();
    for (const correction of corrections) {
      const row = document.createElement('div');
      row.className = 'history-item';
      const label = document.createElement('div');
      label.textContent = `${correction.question}: saved for this session`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = 'Save as preference';
      button.addEventListener('click', () => {
        void backendJson('/v1/corrections/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: correction.question,
            answer: correction.value,
            persist: 'preference',
            category: /role description|responsibilities/i.test(correction.question)
              ? 'employment_responsibilities'
              : /family name|last name/i.test(correction.question)
                ? 'last_name'
                : /first name|given name/i.test(correction.question)
                  ? 'first_name'
                  : /email/i.test(correction.question)
                    ? 'email'
                    : /non[-\s]?compete|non[-\s]?solicitation/i.test(correction.question)
                      ? 'non_compete_agreement'
                      : /relative|partner|spouse/i.test(correction.question)
                        ? 'relatives_at_company'
                        : /sponsor/i.test(correction.question)
                          ? 'visa_sponsorship'
                          : /authori[sz]ed to work|eligib/i.test(correction.question)
                            ? 'work_authorization'
                            : '',
            company: correction.sectionContext,
          }),
        }).then(() => {
          button.textContent = 'Saved';
          button.disabled = true;
        });
      });
      row.append(label, button);
      list.appendChild(row);
    }
  } catch {
    list.textContent = 'Corrections unavailable until the application tab is connected.';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  void initPopup();
});
