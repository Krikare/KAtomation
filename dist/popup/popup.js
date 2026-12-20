"use strict";
(() => {
  // src/shared/automationTypes.ts
  var DEFAULT_AUTOMATION_STATUS = {
    state: "IDLE",
    backendConnected: false,
    modelAvailable: false,
    company: "",
    jobTitle: "",
    detectedFields: 0,
    completedFields: 0,
    currentAction: "Idle",
    progress: 0,
    paused: false,
    lastError: ""
  };

  // src/shared/backend.ts
  var BACKEND_BASE = "http://127.0.0.1:8765";
  var TOKEN_STORAGE_KEY = "katomation_backend_token";
  var AUTOMATION_PREFS_KEY = "katomation_automation_prefs";
  var DEFAULT_AUTOMATION_PREFS = {
    automaticApplication: true,
    automaticSubmission: false
  };
  function isExtensionPage() {
    return typeof location !== "undefined" && location.protocol === "chrome-extension:";
  }
  async function ensurePaired() {
    const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
    const existing = stored[TOKEN_STORAGE_KEY];
    if (typeof existing === "string" && existing.trim()) {
      return existing.trim();
    }
    if (isExtensionPage()) {
      return pairWithBackend();
    }
    const response = await chrome.runtime.sendMessage({ type: "ENSURE_PAIRED" });
    if (response && "token" in response && response.ok && response.token) {
      return response.token;
    }
    throw new Error(response && "error" in response ? response.error : "Unable to pair with the local KAtomation backend.");
  }
  async function getBackendToken() {
    return ensurePaired();
  }
  async function pairWithBackend() {
    const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      throw new Error("Unable to pair with the local KAtomation backend.");
    }
    const payload = await response.json();
    if (!payload.token) {
      throw new Error("Backend pairing response did not include a token.");
    }
    await chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: payload.token });
    return payload.token;
  }
  async function backendFetch(path, init = {}) {
    const token = await getBackendToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    return fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
  }
  async function backendJson(path, init = {}) {
    const response = await backendFetch(path, init);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Backend ${path} failed: ${response.status} ${detail}`);
    }
    return await response.json();
  }
  async function getAutomationPrefs() {
    const stored = await chrome.storage.local.get(AUTOMATION_PREFS_KEY);
    const raw = stored[AUTOMATION_PREFS_KEY];
    let backendApplication = DEFAULT_AUTOMATION_PREFS.automaticApplication;
    let backendSubmission = DEFAULT_AUTOMATION_PREFS.automaticSubmission;
    try {
      const status = await backendJson("/v1/status");
      if (typeof status.automatic_application === "boolean") {
        backendApplication = status.automatic_application;
      }
      if (typeof status.automatic_submission === "boolean") {
        backendSubmission = status.automatic_submission;
      }
    } catch {
    }
    return {
      automaticApplication: raw?.automaticApplication ?? backendApplication,
      automaticSubmission: raw?.automaticSubmission ?? backendSubmission
    };
  }
  async function saveAutomationPrefs(prefs) {
    await chrome.storage.local.set({ [AUTOMATION_PREFS_KEY]: prefs });
  }

  // src/popup/popup.ts
  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = value;
    }
  }
  function renderAutomation(status) {
    setText("employer", status.company || "\u2014");
    setText("job-title", status.jobTitle || "\u2014");
    setText("field-counts", `${status.completedFields} / ${status.detectedFields}`);
    setText("current-action", status.currentAction || status.state);
    setText("state-label", status.lastError || `State: ${status.state}`);
    const bar = document.getElementById("progress-bar");
    if (bar) {
      bar.style.width = `${Math.max(0, Math.min(100, status.progress))}%`;
    }
  }
  async function refreshBackend() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_BACKEND_STATUS"
      });
      if (response.ok && "backend" in response) {
        const backend = response.backend;
        setText("backend-status", "Connected");
        setText("model-status", backend.model_available ? "Available" : "Missing");
        return;
      }
    } catch {
    }
    setText("backend-status", "Disconnected");
    setText("model-status", "Unavailable");
  }
  async function refreshAutomation() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_AUTOMATION_STATUS"
      });
      if (response.ok && "automation" in response) {
        renderAutomation(response.automation);
        return;
      }
    } catch {
    }
    renderAutomation(DEFAULT_AUTOMATION_STATUS);
  }
  async function refreshHistory() {
    const list = document.getElementById("history-list");
    if (!list) {
      return;
    }
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_HISTORY"
      });
      if (response.ok && "history" in response) {
        const payload = response.history;
        const apps = payload.applications ?? [];
        if (apps.length === 0) {
          list.textContent = "No applications recorded yet.";
          return;
        }
        list.replaceChildren();
        for (const app of apps.slice(0, 6)) {
          const row = document.createElement("div");
          row.className = "history-row";
          row.textContent = `${app.company_name || "Unknown"} \u2014 ${app.job_title || "Role"} (${app.status})`;
          list.appendChild(row);
        }
        return;
      }
    } catch {
    }
    list.textContent = "History unavailable until the backend is running.";
  }
  async function sendTabCommand(type) {
    await chrome.runtime.sendMessage({ type });
    await refreshAutomation();
  }
  async function initPopup() {
    const prefs = await getAutomationPrefs();
    const autoApp = document.getElementById("auto-app");
    const autoSubmit = document.getElementById("auto-submit");
    if (autoApp) {
      autoApp.checked = prefs.automaticApplication;
      autoApp.addEventListener("change", () => {
        void saveAutomationPrefs({
          automaticApplication: autoApp.checked,
          automaticSubmission: autoSubmit?.checked ?? false
        });
      });
    }
    if (autoSubmit) {
      autoSubmit.checked = prefs.automaticSubmission;
      autoSubmit.addEventListener("change", () => {
        void saveAutomationPrefs({
          automaticApplication: autoApp?.checked ?? true,
          automaticSubmission: autoSubmit.checked
        });
      });
    }
    document.getElementById("start-btn")?.addEventListener("click", () => {
      void sendTabCommand("START_AUTOMATION");
    });
    document.getElementById("pause-btn")?.addEventListener("click", () => {
      void sendTabCommand("PAUSE_AUTOMATION");
    });
    document.getElementById("stop-btn")?.addEventListener("click", () => {
      void sendTabCommand("STOP_AUTOMATION");
    });
    document.getElementById("settings-btn")?.addEventListener("click", () => {
      void chrome.runtime.openOptionsPage();
    });
    await Promise.all([refreshBackend(), refreshAutomation(), refreshHistory()]);
  }
  document.addEventListener("DOMContentLoaded", () => {
    void initPopup();
  });
})();
