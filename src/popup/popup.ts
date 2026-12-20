import type { AutomationStatus } from '../shared/automationTypes';
import { DEFAULT_AUTOMATION_STATUS } from '../shared/automationTypes';
import {
  getAutomationPrefs,
  saveAutomationPrefs,
} from '../shared/backend';
import type { ExtensionMessage, ExtensionMessageResponse } from '../shared/types';

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = value;
  }
}

function renderAutomation(status: AutomationStatus): void {
  setText('employer', status.company || '—');
  setText('job-title', status.jobTitle || '—');
  setText('field-counts', `${status.completedFields} / ${status.detectedFields}`);
  setText('current-action', status.currentAction || status.state);
  setText('state-label', status.lastError || `State: ${status.state}`);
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

async function refreshAutomation(): Promise<void> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'GET_AUTOMATION_STATUS',
    } satisfies ExtensionMessage)) as ExtensionMessageResponse;
    if (response.ok && 'automation' in response) {
      renderAutomation(response.automation as AutomationStatus);
      return;
    }
  } catch {
    // Content script may be unavailable.
  }
  renderAutomation(DEFAULT_AUTOMATION_STATUS);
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
): Promise<void> {
  await chrome.runtime.sendMessage({ type } satisfies ExtensionMessage);
  await refreshAutomation();
}

async function initPopup(): Promise<void> {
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

  document.getElementById('start-btn')?.addEventListener('click', () => {
    void (async () => {
      await sendTabCommand('START_AUTOMATION');
      for (let attempt = 0; attempt < 8; attempt += 1) {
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

  await Promise.all([refreshBackend(), refreshAutomation(), refreshHistory()]);
}

document.addEventListener('DOMContentLoaded', () => {
  void initPopup();
});
