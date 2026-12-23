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
    lastError: "",
    workflowStage: "",
    blockingReason: ""
  };

  // src/shared/backend.ts
  var BACKEND_BASE = "http://127.0.0.1:8765";
  var TOKEN_STORAGE_KEY = "katomation_backend_token";
  var AUTOMATION_PREFS_KEY = "katomation_automation_prefs";
  var DEFAULT_AUTOMATION_PREFS = {
    automaticApplication: true,
    automaticSubmission: false
  };
  function isExtensionContext() {
    return typeof location !== "undefined" && location.protocol === "chrome-extension:";
  }
  function createRequestId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  }
  function logStage(stage, details) {
    console.info("[katomation]", { stage, ...details });
  }
  async function ensurePaired() {
    const stored = await chrome.storage.local.get(TOKEN_STORAGE_KEY);
    const existing = stored[TOKEN_STORAGE_KEY];
    if (typeof existing === "string" && existing.trim()) {
      return existing.trim();
    }
    if (isExtensionContext()) {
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
    if (!isExtensionContext()) {
      throw new Error("Pairing must run in the extension service worker.");
    }
    const requestId = createRequestId();
    logStage("pair_start", { requestId, context: "extension" });
    const response = await fetch(`${BACKEND_BASE}/v1/pair`, {
      method: "GET",
      headers: { Accept: "application/json" }
    });
    logStage("pair_finish", { requestId, status: response.status });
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
  function headersToRecord(headers) {
    const record = {};
    headers.forEach((value, key) => {
      if (key.toLowerCase() !== "authorization") {
        record[key] = value;
      }
    });
    return record;
  }
  async function proxyBackendFetch(path, init = {}) {
    const requestId = createRequestId();
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("content_proxy_start", {
      requestId,
      path,
      method,
      context: "content_script",
      pageOrigin: typeof location !== "undefined" ? location.origin : ""
    });
    const proxyMessage = {
      type: "BACKEND_REQUEST",
      requestId,
      path,
      method,
      headers: headersToRecord(headers)
    };
    if (typeof init.body === "string") {
      proxyMessage.body = init.body;
    }
    const proxied = await chrome.runtime.sendMessage(proxyMessage);
    if (!proxied) {
      logStage("content_proxy_finish", { requestId, path, status: 0, error: "No background response" });
      throw new Error("Application API proxy returned no response.");
    }
    logStage("content_proxy_finish", {
      requestId,
      path,
      status: proxied.status,
      error: proxied.error || ""
    });
    if (proxied.error && proxied.status === 0) {
      throw new Error(proxied.error);
    }
    return new Response(proxied.body, {
      status: proxied.status || 502,
      headers: { "Content-Type": "application/json" }
    });
  }
  async function backendFetch(path, init = {}) {
    if (!isExtensionContext()) {
      return proxyBackendFetch(path, init);
    }
    const requestId = createRequestId();
    const token = await getBackendToken();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    logStage("extension_fetch_start", {
      requestId,
      path,
      method: (init.method || "GET").toUpperCase(),
      context: "extension"
    });
    let response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    if (response.status === 401) {
      await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
      const refreshed = await pairWithBackend();
      headers.set("Authorization", `Bearer ${refreshed}`);
      response = await fetch(`${BACKEND_BASE}${path}`, { ...init, headers });
    }
    logStage("extension_fetch_finish", { requestId, path, status: response.status });
    return response;
  }
  async function backendJson(path, init = {}) {
    const response = await backendFetch(path, init);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Application API ${path} failed: ${response.status} ${detail}`);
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
  function setMessagingStatus(message, tone = "info") {
    const el = document.getElementById("messaging-status");
    if (!el) {
      return;
    }
    const trimmed = message.trim();
    if (!trimmed) {
      el.textContent = "";
      el.hidden = true;
      el.className = "messaging-status";
      return;
    }
    el.textContent = trimmed;
    el.hidden = false;
    el.className = `messaging-status messaging-status--${tone}`;
  }
  function renderTabConnection(connection) {
    const el = document.getElementById("tab-connection");
    if (!el) {
      return;
    }
    if (!connection) {
      el.textContent = "Unknown";
      el.removeAttribute("title");
      return;
    }
    if (connection.connected) {
      const tabPart = connection.tabId !== void 0 ? `tab ${connection.tabId}` : "active";
      const verPart = connection.version ? `v${connection.version}` : "connected";
      el.textContent = `Connected (${tabPart} \xB7 ${verPart})`;
      el.title = [connection.url, connection.loadedAt ? `Loaded ${connection.loadedAt}` : ""].filter(Boolean).join(" | ");
      return;
    }
    el.textContent = connection.tabId !== void 0 ? `Disconnected (tab ${connection.tabId})` : "Disconnected";
    el.title = connection.error || connection.url || "Content script is not connected.";
  }
  function executionLabel(status) {
    switch (status.state) {
      case "WAITING_FOR_FORM_READY":
        return "Waiting for form";
      case "WAITING_FOR_RESUME_UPLOAD":
      case "WAITING_FOR_CV":
      case "WAITING_FOR_PORTAL_RESUME_PROCESSING":
      case "RESUME_UPLOAD_IN_PROGRESS":
        return "Waiting for CV";
      case "SCANNING_FIELDS":
        return "Scanning";
      case "FILLING_FIELDS":
      case "RESOLVING_ANSWERS":
        return "Filling";
      case "VALIDATING_FIELDS":
      case "RESOLVING_ERRORS":
        return "Validating";
      case "NAVIGATING":
        return "Navigating";
      case "PAUSED":
        return "Paused";
      case "FAILED":
      case "SCAN_FAILED":
      case "VALIDATION_FAILED":
        return "Failed";
      case "REVIEWING":
      case "CORRECTING":
        return "Reviewing";
      case "READY_TO_SUBMIT":
        return "Ready to submit";
      default:
        return status.currentAction || status.state;
    }
  }
  function renderAutomation(status) {
    setText("employer", status.company || "\u2014");
    setText("job-title", status.jobTitle || "\u2014");
    setText("field-counts", `${status.completedFields} / ${status.detectedFields}`);
    setText("workflow-stage", status.workflowStage || "\u2014");
    setText("current-action", executionLabel(status));
    setText("state-label", status.lastError || `State: ${status.state}`);
    const messaging = document.getElementById("messaging-status");
    const staleAck = /accepted|acknowledged/i.test(messaging?.textContent || "");
    if (["PAUSED", "FAILED", "SCAN_FAILED", "VALIDATION_FAILED"].includes(status.state)) {
      setMessagingStatus(status.blockingReason || status.lastError || status.currentAction || status.state, "error");
    } else if (status.state === "WAITING_FOR_FORM_READY" || status.state === "WAITING_FOR_RESUME_UPLOAD") {
      setMessagingStatus(status.currentAction || executionLabel(status), "info");
    } else if (staleAck) {
      setMessagingStatus(executionLabel(status), "info");
    }
    const blocking = document.getElementById("blocking-reason");
    if (blocking) {
      const reason = status.blockingReason || "";
      blocking.textContent = reason ? `Blocked: ${reason}` : "";
      blocking.hidden = !reason;
    }
    const apiFailed = /application api|failed to fetch|proxy/i.test(`${status.currentAction} ${status.lastError}`);
    if (apiFailed) {
      setText("application-api-status", "Failed");
    } else if (status.backendConnected || status.detectedFields > 0) {
      setText("application-api-status", "Ready");
    } else {
      setText("application-api-status", "Idle");
    }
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
  async function refreshTabConnection() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "CHECK_TAB_CONNECTION"
      });
      if (response?.ok && "connection" in response) {
        renderTabConnection(response.connection);
        if (!response.connection.connected && response.connection.error) {
          setMessagingStatus(response.connection.error, "error");
        }
        return;
      }
      const err = response && !response.ok && "error" in response ? response.error : "Tab connection check failed.";
      renderTabConnection({ connected: false, error: err });
      setMessagingStatus(err, "error");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unable to check active tab connection.";
      renderTabConnection({ connected: false, error: detail });
      setMessagingStatus(detail, "error");
    }
  }
  async function refreshAutomation() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_AUTOMATION_STATUS"
      });
      if (response && "connection" in response && response.connection) {
        renderTabConnection(response.connection);
      }
      if (response?.ok && "automation" in response) {
        renderAutomation(response.automation);
        return;
      }
      const err = response && !response.ok && "error" in response ? response.error : "Unable to read automation status from the active tab.";
      renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: err, currentAction: "Tab unreachable" });
      setMessagingStatus(err, "error");
      return;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Extension background worker did not respond.";
      renderTabConnection({ connected: false, error: detail });
      renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: detail, currentAction: "Messaging error" });
      setMessagingStatus(detail, "error");
    }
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
    try {
      const response = await chrome.runtime.sendMessage({ type });
      if (!response) {
        const detail = `No response from background service worker for ${type}.`;
        setMessagingStatus(detail, "error");
        return false;
      }
      if ("connection" in response && response.connection) {
        renderTabConnection(response.connection);
      }
      if (!response.ok) {
        const detail = "error" in response ? response.error : `Command ${type} failed.`;
        setMessagingStatus(detail, "error");
        renderAutomation({ ...DEFAULT_AUTOMATION_STATUS, lastError: detail, currentAction: "Command failed" });
        return false;
      }
      if ("automation" in response) {
        renderAutomation(response.automation);
      }
      await refreshAutomation();
      const latest = await chrome.runtime.sendMessage({
        type: "GET_AUTOMATION_STATUS"
      });
      const automation = latest && "automation" in latest ? latest.automation : void 0;
      if (automation && ["PAUSED", "FAILED", "SCAN_FAILED", "VALIDATION_FAILED"].includes(automation.state)) {
        setMessagingStatus(automation.blockingReason || automation.lastError || automation.currentAction, "error");
      } else if ("ack" in response && response.ack) {
        setMessagingStatus(response.ack.message, "info");
      } else {
        setMessagingStatus(`${type} acknowledged.`, "info");
      }
      return true;
    } catch (error) {
      const detail = error instanceof Error ? error.message : `Failed to send ${type}.`;
      renderTabConnection({ connected: false, error: detail });
      setMessagingStatus(detail, "error");
      return false;
    }
  }
  async function initPopup() {
    document.getElementById("start-btn")?.addEventListener("click", () => {
      void (async () => {
        const started = await sendTabCommand("START_AUTOMATION");
        if (!started) {
          return;
        }
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          await refreshAutomation();
        }
      })();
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
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === "AUTOMATION_STATUS" && message.status) {
        const next = message.status;
        renderAutomation(next);
      }
    });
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
    await Promise.all([
      refreshBackend(),
      refreshTabConnection(),
      refreshAutomation(),
      refreshHistory(),
      refreshCorrections()
    ]);
  }
  async function refreshCorrections() {
    const list = document.getElementById("correction-list");
    if (!list) {
      return;
    }
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_SESSION_CORRECTIONS"
      });
      const corrections = response && "corrections" in response ? response.corrections : [];
      if (!corrections.length) {
        list.textContent = "No manual corrections yet.";
        return;
      }
      list.replaceChildren();
      for (const correction of corrections) {
        const row = document.createElement("div");
        row.className = "history-item";
        const label = document.createElement("div");
        label.textContent = `${correction.question}: saved for this session`;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-secondary";
        button.textContent = "Save as preference";
        button.addEventListener("click", () => {
          void backendJson("/v1/corrections/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question: correction.question,
              answer: correction.value,
              persist: "preference",
              category: /role description|responsibilities/i.test(correction.question) ? "employment_responsibilities" : /family name|last name/i.test(correction.question) ? "last_name" : /first name|given name/i.test(correction.question) ? "first_name" : /email/i.test(correction.question) ? "email" : /non[-\s]?compete|non[-\s]?solicitation/i.test(correction.question) ? "non_compete_agreement" : /relative|partner|spouse/i.test(correction.question) ? "relatives_at_company" : /sponsor/i.test(correction.question) ? "visa_sponsorship" : /authori[sz]ed to work|eligib/i.test(correction.question) ? "work_authorization" : "",
              company: correction.sectionContext
            })
          }).then(() => {
            button.textContent = "Saved";
            button.disabled = true;
          });
        });
        row.append(label, button);
        list.appendChild(row);
      }
    } catch {
      list.textContent = "Corrections unavailable until the application tab is connected.";
    }
  }
  document.addEventListener("DOMContentLoaded", () => {
    void initPopup();
  });
})();
