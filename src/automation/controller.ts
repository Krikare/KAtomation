import { recordFieldDiagnostic, recordStartDiagnostic } from './diagnostics';
import { detectControlKind } from './controlDispatcher';
import {
  blockingValidationErrors,
  collectValidationErrors,
  errorMentionsField,
  fieldIsSatisfied,
  fillField,
  findFieldElement,
} from './filler';
import { detectApplicationForm, detectWorkflowStage, hasMeaningfulValue, requiredResumeMissing } from './formDetector';
import {
  FORM_READY_TIMEOUT_MS,
  hasLoadingIndicator,
  isFormHydrated,
  isFormSettled,
  looksLikePendingApplication,
  waitForFormReady,
} from './formReadiness';
import {
  activeApplicationStage,
  clickControl,
  detectConfirmation,
  findBackControl,
  findNextControl,
  findSectionControl,
  findSubmitControl,
  isReviewStage,
} from './navigator';
import {
  detectCaptchaOrMfa,
  detectLoginWall,
  extractJobText,
  scanDocument,
} from '../scanner/formScanner';
import type { AnswerDecision, AutomationState, AutomationStatus, ScannedField } from '../shared/automationTypes';
import { DEFAULT_AUTOMATION_STATUS } from '../shared/automationTypes';
import {
  authorizeOrigin,
  backendJson,
  ensurePaired,
  getAutomationPrefs,
  isOriginAuthorized,
} from '../shared/backend';
import { installUserControlGuards, isAutomationBusy, wasManuallyEdited } from './userControl';
import {
  ensureMissingExperienceRecords,
  ensurePortfolioWebsite,
  pageLooksLikeExperience,
  portfolioWebsiteSatisfied,
  verifyExperienceReconciliation,
} from './experienceReconcile';
import {
  persistAuthorizedConsents,
  recordSessionConsent,
  requiredConsentTargets,
  requiredConsentsSatisfied,
} from './consent';
import { auditReviewPage, reviewPageReady } from './reviewAudit';
import { detectActiveStage } from './stageDetection';
import { evaluateReadyToSubmit } from './completionGate';

const MAX_LOOPS = 12;
const MAX_PAGES = 16;
const MAX_NAV_RETRIES = 2;
const MAX_CORRECTIONS = 3;
const READY_TO_SUBMIT_MESSAGE =
  'Application completed and verified.\nAutomatic submission is currently disabled.';
const WATCH_DEBOUNCE_MS = 800;

interface SessionPayload {
  sessionId: string;
  cvId: string;
  submitted: boolean;
  loops: number;
  pages: number;
  lastSignature: string;
}

let status: AutomationStatus = { ...DEFAULT_AUTOMATION_STATUS };
let paused = false;
let stopped = false;
let running = false;
let completed = false;
let suppressAutoStart = false;
let pendingManualStart = false;
let resumeAdvanceClicked = false;
let sessionGeneration = 0;
let navRetries = 0;
let lastNavErrorSignature = '';
let lastClickedStage = '';
let correctionAttempts = 0;
let watchTimer: number | undefined;
let awaitingManualConsent = false;
let verificationSessionId = '';
let lastObservedStage = '';
let lastDocumentId = '';
let session: SessionPayload = {
  sessionId: `sess_${Date.now()}`,
  cvId: '',
  submitted: false,
  loops: 0,
  pages: 0,
  lastSignature: '',
};

function currentDocumentId(): string {
  return `${location.origin}${location.pathname}`;
}

function resetVerification(reason: string): void {
  verificationSessionId = '';
  session.lastSignature = '';
  correctionAttempts = 0;
  if (status.state === 'READY_TO_SUBMIT') {
    setStatus({
      state: 'IDLE',
      currentAction: 'Previous verification was cleared',
      blockingReason: reason,
      progress: 0,
    });
  }
}

function beginManualSession(): void {
  const previousState = status.state;
  session = {
    sessionId: `sess_${Date.now()}`,
    cvId: session.cvId,
    submitted: false,
    loops: 0,
    pages: 0,
    lastSignature: '',
  };
  completed = false;
  verificationSessionId = '';
  lastObservedStage = '';
  lastDocumentId = currentDocumentId();
  correctionAttempts = 0;
  navRetries = 0;
  lastNavErrorSignature = '';
  lastClickedStage = '';
  resumeAdvanceClicked = false;
  const stage = detectActiveStage(document);
  setStatus({
    paused: false,
    lastError: '',
    detectedFields: 0,
    completedFields: 0,
    workflowStage: stage.label || stage.kind,
    blockingReason: '',
    currentAction: 'Starting automation...',
    progress: 0,
  });
  recordStartDiagnostic({
    documentId: currentDocumentId(),
    sessionId: session.sessionId,
    previousState,
    newState: status.state,
    workflowStage: stage.label || stage.kind,
    evidence: stage.evidence,
    discoveredFields: 0,
    resolvedFields: 0,
    verifiedFields: 0,
    navigationDecision: 'inspect-live-page',
    blockingReason: '',
  });
}

function syncStageObservation(): void {
  const stage = detectActiveStage(document);
  const documentId = currentDocumentId();
  const stageKey = `${stage.kind}:${stage.label}`;
  if (lastDocumentId && lastDocumentId !== documentId) {
    resetVerification('The application document changed.');
  }
  if (lastObservedStage && lastObservedStage !== stageKey) {
    resetVerification('The active application stage changed.');
  }
  lastDocumentId = documentId;
  lastObservedStage = stageKey;
  setStatus({ workflowStage: stage.label || stage.kind });
}

function setStatus(patch: Partial<AutomationStatus>): void {
  status = { ...status, ...patch };
  try {
    void chrome.runtime.sendMessage({ type: 'AUTOMATION_STATUS', status });
  } catch {
    // Popup may be closed.
  }
}

export function getAutomationStatus(): AutomationStatus {
  return status;
}

export function pauseAutomation(): void {
  paused = true;
  sessionGeneration += 1;
  setStatus({ state: 'PAUSED', paused: true, currentAction: 'Paused' });
}

export function resumeAutomation(): void {
  paused = false;
  stopped = false;
  suppressAutoStart = false;
  pendingManualStart = true;
  setStatus({ paused: false, currentAction: 'Resumed' });
  if (!running) {
    void startAutomation({ manual: true });
  }
}

export function stopAutomation(): void {
  stopped = true;
  paused = false;
  running = false;
  suppressAutoStart = true;
  pendingManualStart = false;
  resumeAdvanceClicked = false;
  lastClickedStage = '';
  correctionAttempts = 0;
  sessionGeneration += 1;
  setStatus({ state: 'IDLE', currentAction: 'Stopped', paused: false });
}

function setPausedStatus(patch: Partial<AutomationStatus>): void {
  paused = true;
  pendingManualStart = false;
  sessionGeneration += 1;
  setStatus({ state: 'PAUSED', paused: true, ...patch });
}

function sessionCancelled(generation: number): boolean {
  return stopped || paused || generation !== sessionGeneration;
}

async function persist(state: AutomationState): Promise<void> {
  try {
    await backendJson('/v1/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: session.sessionId,
        origin: location.origin,
        state,
        payload: session,
      }),
    });
  } catch {
    // Session persistence is best-effort if the backend blips.
  }
}

async function waitIfPaused(): Promise<void> {
  while (paused && !stopped) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Optional local CV parse. Never required for application automation. */
export async function parseUploadedCv(file: File): Promise<string> {
  const content_base64 = await fileToBase64(file);
  const parsed = await backendJson<{ cv_id: string }>('/v1/resume/parse-json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, content_base64 }),
  });
  session.cvId = parsed.cv_id;
  return parsed.cv_id;
}

function isResumeHoldStage(stage: string): boolean {
  return (
    stage === 'WAITING_FOR_RESUME_UPLOAD' ||
    stage === 'RESUME_UPLOAD_IN_PROGRESS' ||
    stage === 'WAITING_FOR_PORTAL_RESUME_PROCESSING'
  );
}

async function waitForApplicationForm(timeoutMs = FORM_READY_TIMEOUT_MS): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const workflow = detectWorkflowStage(document, location.href);
    if (workflow.workflowStage === 'APPLICATION_FORM_READY' && workflow.detected) {
      return true;
    }
    if (workflow.workflowStage === 'WAITING_FOR_PORTAL_RESUME_PROCESSING') {
      setStatus({
        state: 'WAITING_FOR_PORTAL_RESUME_PROCESSING',
        currentAction: workflow.reason,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return detectWorkflowStage(document, location.href).workflowStage === 'APPLICATION_FORM_READY';
}

async function advanceAfterSuccessfulResumeUpload(): Promise<boolean> {
  const workflow = detectWorkflowStage(document, location.href);
  if (workflow.workflowStage !== 'RESUME_UPLOAD_SUCCEEDED') {
    return workflow.workflowStage === 'APPLICATION_FORM_READY';
  }
  setStatus({
    state: 'RESUME_UPLOAD_SUCCEEDED',
    currentAction: 'Resume uploaded successfully. Continuing to the application form.',
  });
  const next = findNextControl(document);
  if (!next) {
    setStatus({
      state: 'RESUME_UPLOAD_SUCCEEDED',
      currentAction: 'Resume uploaded successfully. Waiting for an enabled Next button.',
    });
    return false;
  }
  if (!resumeAdvanceClicked) {
    if (stopped || paused) {
      return false;
    }
    setStatus({ state: 'NAVIGATING', currentAction: 'Opening the application form after resume upload' });
    clickControl(next);
    resumeAdvanceClicked = true;
  }
  return waitForApplicationForm();
}

async function waitForFieldChange(previous: string, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const next = signature(scanDocument(document).filter((field) => field.field_type !== 'file'));
    if (next !== previous) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

async function waitForStageChange(previousStage: string, previousSignature: string, timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const stage = activeApplicationStage(document);
    const nextSignature = signature(answerableFields());
    if (previousStage) {
      if (stage && stage !== previousStage) {
        return true;
      }
    } else if (nextSignature && nextSignature !== previousSignature) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const stage = activeApplicationStage(document);
  return Boolean(stage && previousStage && stage !== previousStage);
}

function signature(fields: ScannedField[]): string {
  return fields.map((field) => `${field.field_id}:${field.current_value}:${field.validation_status}`).join('|');
}

function answerableFields(): ScannedField[] {
  return scanDocument(document).filter((field) => field.field_type !== 'file');
}

async function resolveFields(
  fields: ScannedField[],
  job: { company: string; title: string; text: string; location?: string },
): Promise<AnswerDecision[]> {
  const payload = await backendJson<{ decisions: AnswerDecision[] }>('/v1/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: fields.map((field) => ({
        field_id: field.field_id,
        question_text: field.question_text,
        field_type: field.field_type,
        available_options: field.available_options,
        required: field.required,
        current_value: field.current_value,
        section_context: field.section_context,
        visibility: field.visibility,
        enabled: field.enabled,
        validation_status: field.validation_status,
        manual_edit: wasManuallyEdited(field.field_id),
      })),
      job_text: job.text,
      company_name: job.company,
      job_title: job.title,
      location: job.location || '',
      cv_id: session.cvId,
    }),
  });
  return payload.decisions;
}

async function recordHistory(statusValue: string, confirmation = '', errors = ''): Promise<void> {
  const job = extractJobText(document, location.href);
  try {
    await backendJson('/v1/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_name: job.company,
        job_title: job.title,
        id: session.sessionId,
        job_url: location.href,
        platform: location.hostname,
        cv_identifier: session.cvId,
        status: statusValue,
        confirmation,
        errors,
      }),
    });
  } catch {
    // History write failures should not crash the page.
  }
}

export async function startAutomation(options: { manual?: boolean } = {}): Promise<void> {
  if (running) {
    return;
  }
  if (options.manual) {
    stopped = false;
    paused = false;
    suppressAutoStart = false;
    pendingManualStart = true;
    beginManualSession();
    await authorizeOrigin(location.origin);
    if (requiredConsentsSatisfied(document)) {
      const targets = requiredConsentTargets(document);
      recordSessionConsent(targets);
      await persistAuthorizedConsents(targets);
      awaitingManualConsent = false;
    }
  }
  await runAutomationLoop({ manual: Boolean(options.manual) });
}

export async function runAutomationLoop(options: { manual?: boolean } = {}): Promise<void> {
  if (running) {
    return;
  }
  if (completed && !options.manual) {
    return;
  }
  if (!options.manual && (stopped || paused || suppressAutoStart)) {
    return;
  }
  running = true;
  try {
    const generation = sessionGeneration;
  const prefs = await getAutomationPrefs();
  if (!options.manual && !prefs.automaticApplication) {
    setStatus({ state: 'IDLE', currentAction: 'Automatic application is disabled' });
    running = false;
    return;
  }
  if (!options.manual && !(await isOriginAuthorized(location.origin))) {
    setStatus({
      state: 'IDLE',
      currentAction: 'Authorize this application with Start / Resume Application',
    });
    running = false;
    return;
  }

  try {
    await ensurePaired();
    const backend = await backendJson<{ model_available: boolean; backend: string }>('/v1/status');
    setStatus({ backendConnected: true, modelAvailable: backend.model_available });
  } catch (error) {
    setStatus({
      state: 'FAILED',
      backendConnected: false,
      lastError: error instanceof Error ? error.message : 'Application API unavailable',
      currentAction: 'Application API unavailable',
    });
    running = false;
    return;
  }

  const blocked = detectCaptchaOrMfa(document);
  if (blocked) {
    setPausedStatus({ currentAction: blocked, lastError: blocked });
    await recordHistory('PAUSED', '', blocked);
    running = false;
    return;
  }
  if (detectLoginWall(document)) {
    setStatus({ state: 'WAITING_FOR_LOGIN', currentAction: 'Waiting for manual login' });
    running = false;
    return;
  }

  const workflow = detectWorkflowStage(document, location.href);
  const startStage = detectActiveStage(document);
  recordStartDiagnostic({
    documentId: currentDocumentId(),
    sessionId: session.sessionId,
    previousState: status.state,
    newState: status.state,
    workflowStage: startStage.label || startStage.kind,
    evidence: startStage.evidence,
    discoveredFields: status.detectedFields,
    resolvedFields: 0,
    verifiedFields: status.completedFields,
    navigationDecision: options.manual ? 'manual-start-inspect' : 'auto-start-inspect',
    blockingReason: '',
  });
  setStatus({ workflowStage: startStage.label || startStage.kind });
  if (isResumeHoldStage(workflow.workflowStage)) {
    resetVerification('CV upload stage detected.');
    setStatus({
      state: workflow.workflowStage as AutomationState,
      currentAction: workflow.reason,
      workflowStage: startStage.label || 'Autofill with Resume',
    });
    running = false;
    return;
  }
  if (workflow.workflowStage === 'RESUME_UPLOAD_SUCCEEDED') {
    resetVerification('CV upload stage detected.');
    const advanced = await advanceAfterSuccessfulResumeUpload();
    if (!advanced) {
      running = false;
      return;
    }
  }

  let form = detectApplicationForm(document, location.href);
  if (!form.detected && (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document))) {
    setStatus({
      state: 'WAITING_FOR_FORM_READY',
      currentAction: 'Waiting for form',
      blockingReason: 'The application form is still loading.',
    });
    const ready = await waitForFormReady(document, {
      url: location.href,
      cancelled: () => stopped || paused || generation !== sessionGeneration,
    });
    if (ready === 'cancelled') {
      running = false;
      return;
    }
    form = detectApplicationForm(document, location.href);
  }
  if (!form.detected) {
    setStatus({
      state: looksLikePendingApplication(document, location.href) ? 'WAITING_FOR_FORM_READY' : 'IDLE',
      currentAction: form.reason,
      blockingReason: looksLikePendingApplication(document, location.href) ? 'The application form is still loading.' : '',
    });
    running = false;
    return;
  }
  setStatus({ state: 'APPLICATION_FORM_READY', currentAction: 'Application form is ready' });

  await backendJson<{ duplicate: unknown }>('/v1/history/duplicate-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_url: location.href, company_name: extractJobText(document, location.href).company, job_title: extractJobText(document, location.href).title }),
  }).catch(() => ({ duplicate: null }));

  await recordHistory('IN_PROGRESS');

  for (let page = 0; page < MAX_PAGES && !stopped; page += 1) {
    session.pages = page;
    await waitIfPaused();
    if (sessionCancelled(generation) && stopped) {
      running = false;
      return;
    }
    if (paused) {
      running = false;
      return;
    }
    const currentWorkflow = detectWorkflowStage(document, location.href);
    if (isResumeHoldStage(currentWorkflow.workflowStage)) {
      resetVerification('CV upload stage detected.');
      setStatus({
        state: currentWorkflow.workflowStage as AutomationState,
        currentAction: currentWorkflow.reason,
      });
      running = false;
      return;
    }
    if (currentWorkflow.workflowStage === 'RESUME_UPLOAD_SUCCEEDED') {
      const advanced = await advanceAfterSuccessfulResumeUpload();
      if (!advanced) {
        running = false;
        return;
      }
    }
    const job = extractJobText(document, location.href);
    const stage = detectApplicationForm(document, location.href);
    syncStageObservation();
    const activeStage = detectActiveStage(document);
    setStatus({
      state: 'AUTOMATION_ACTIVE',
      company: job.company,
      jobTitle: job.title,
      workflowStage: activeStage.label || activeStage.kind,
      currentAction: `Analyzing ${activeStage.label || stage.stage || 'application form'}`,
    });
    await persist('ANALYZING_JOB');

    let completedFields = 0;
    let resolvedCount = 0;
    for (let loop = 0; loop < MAX_LOOPS && !stopped; loop += 1) {
      session.loops = loop;
      await waitIfPaused();
      if (stopped || paused || generation !== sessionGeneration) {
        running = false;
        return;
      }
      syncStageObservation();
      if (reviewPageReady(document) || isReviewStage(document)) {
        break;
      }
      setStatus({ state: 'SCANNING_FIELDS', currentAction: 'Scanning application fields' });
      const experienceReady = await ensureMissingExperienceRecords(document);
      if (!experienceReady.ok) {
        setPausedStatus({
          currentAction: experienceReady.reason,
          lastError: experienceReady.reason,
          blockingReason: experienceReady.reason,
        });
        running = false;
        return;
      }
      await ensurePortfolioWebsite(document);
      let fields = answerableFields();
      if (fields.length === 0 && !reviewPageReady(document) && !isReviewStage(document) && !isFormSettled(document)) {
        setStatus({
          state: 'WAITING_FOR_FORM_READY',
          currentAction: 'Waiting for form',
          blockingReason: 'The application form is still loading.',
        });
        const ready = await waitForFormReady(document, {
          url: location.href,
          cancelled: () => stopped || paused || generation !== sessionGeneration,
        });
        if (ready === 'cancelled') {
          running = false;
          return;
        }
        fields = answerableFields();
      }
      setStatus({ detectedFields: fields.length, progress: Math.min(90, 10 + page * 10 + loop * 5) });
      await persist('SCANNING_FIELDS');
      const liveStage = detectActiveStage(document);
      if (fields.length === 0 && !liveStage.reviewActive && isFormSettled(document)) {
        const reason = 'No application fields were detected on an editable page after rescanning.';
        setStatus({
          state: 'SCAN_FAILED',
          currentAction: reason,
          lastError: reason,
          blockingReason: reason,
          workflowStage: liveStage.label || liveStage.kind,
        });
        recordStartDiagnostic({
          documentId: currentDocumentId(),
          sessionId: session.sessionId,
          previousState: 'SCANNING_FIELDS',
          newState: 'SCAN_FAILED',
          workflowStage: liveStage.label || liveStage.kind,
          evidence: liveStage.evidence,
          discoveredFields: 0,
          resolvedFields: 0,
          verifiedFields: 0,
          navigationDecision: 'do-not-navigate',
          blockingReason: reason,
        });
        running = false;
        return;
      }

      const sig = signature(fields);
      if (sig && sig === session.lastSignature && loop > 0) {
        break;
      }
      session.lastSignature = sig;

      setStatus({ state: 'RESOLVING_ANSWERS', currentAction: 'Resolving unanswered questions' });
      const decisions = await resolveFields(fields, job);
      resolvedCount = decisions.filter((item) => Boolean(item.predicted_answer)).length;
      const unresolvedRequired = decisions.filter((item) => {
        const field = fields.find((candidate) => candidate.field_id === item.field_id);
        return item.requires_user_input && !(field && hasMeaningfulValue(field.current_value));
      });
      setStatus({ state: 'FILLING_FIELDS', currentAction: 'Filling unanswered fields' });
      completedFields = 0;
      for (const field of fields) {
        if (stopped || paused || generation !== sessionGeneration) {
          running = false;
          return;
        }
        const decision = decisions.find((item) => item.field_id === field.field_id);
        const currentErrors = collectValidationErrors(document);
        const fieldInvalid = field.validation_status === 'invalid' || errorMentionsField(currentErrors, field);
        const decisionWantsChange = Boolean(
          decision?.predicted_answer &&
            decision.source !== 'existing_value' &&
            field.current_value.trim() !== decision.predicted_answer.trim(),
        );
        if (
          decision?.validation_status !== 'clear_optional' &&
          hasMeaningfulValue(field.current_value) &&
          fieldIsSatisfied(document, field) &&
          !fieldInvalid &&
          !decisionWantsChange
        ) {
          completedFields += 1;
          setStatus({ completedFields });
          continue;
        }
        if (!decision) {
          continue;
        }
        const workingField = fieldInvalid ? { ...field, validation_status: 'invalid' } : field;
        const filled = await fillField(document, workingField, decision);
        const el = findFieldElement(document, field);
        const verified = filled && fieldIsSatisfied(document, workingField, decision.predicted_answer || '');
        recordFieldDiagnostic({
          detectedQuestion: field.question_text,
          predictedCategory: decision.category,
          answerSource: decision.source,
          controlType: el ? detectControlKind(el) : field.field_type,
          interactionAction: decision.predicted_answer ? 'fill' : 'skip',
          verification: verified ? 'successful' : 'unsuccessful',
          failureReason: verified
            ? ''
            : decision.abstained
              ? 'No verified answer was available'
              : 'The website did not accept the selected value',
        });
        if (filled) {
          completedFields += 1;
          setStatus({ completedFields });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      setStatus({ completedFields, state: 'VALIDATING_FIELDS', currentAction: 'Validating fields' });
      const errors = blockingValidationErrors(document);
      const rescanned = answerableFields();
      const emptyRequired = rescanned.filter(
        (field) =>
          (field.required || errorMentionsField(errors, field)) &&
          (!hasMeaningfulValue(field.current_value) || !fieldIsSatisfied(document, field) || field.validation_status === 'invalid'),
      );
      const portfolioReady = await portfolioWebsiteSatisfied(document);
      if (errors.length === 0 && unresolvedRequired.length === 0 && emptyRequired.length === 0 && portfolioReady) {
        navRetries = 0;
        lastNavErrorSignature = '';
        break;
      }
      if (!portfolioReady) {
        await ensurePortfolioWebsite(document);
      }
      if (errors.length > 0 && loop >= 2) {
        setPausedStatus({
          currentAction: 'Validation errors remain unresolved',
          lastError: errors.join('; '),
        });
        await recordHistory('PAUSED', '', errors.join('; '));
        running = false;
        return;
      }
      if (unresolvedRequired.length > 0 && loop >= 1) {
        const consentPause = requiredConsentTargets(document).some((target) => !target.checked);
        awaitingManualConsent = consentPause;
        setPausedStatus({
          currentAction: consentPause
            ? 'Waiting for manual consent. Check the required terms to continue.'
            : 'Required question needs a verified answer',
          lastError: unresolvedRequired.map((item) => item.field_id).join(', '),
          blockingReason: consentPause
            ? 'Employer terms have not been authorized. Check the required consent box to continue.'
            : 'A required question still needs a verified answer.',
        });
        await recordHistory('PAUSED', '', consentPause ? 'Waiting for manual consent' : 'Unresolved required questions');
        running = false;
        return;
      }
      setStatus({ state: 'RESOLVING_ERRORS', currentAction: 'Resolving validation errors' });
    }

    const confirmation = detectConfirmation(document);
    if (confirmation.confirmed) {
      completed = true;
      setStatus({ state: 'COMPLETED', currentAction: 'Submission confirmed', progress: 100 });
      await recordHistory('SUBMITTED', confirmation.evidence);
      running = false;
      return;
    }

    if (reviewPageReady(document) || isReviewStage(document)) {
      setStatus({ state: 'REVIEWING', currentAction: 'Reviewing application', workflowStage: 'Review' });
      const audit = await auditReviewPage(document);
      verificationSessionId = session.sessionId;
      if (audit.mismatches.length > 0) {
        if (correctionAttempts >= MAX_CORRECTIONS) {
          const reason = audit.mismatches.map((item) => `${item.section}: ${item.reason}`).join(' ');
          setStatus({
            state: 'VALIDATION_FAILED',
            currentAction: 'Review audit found unresolved inconsistencies',
            lastError: reason,
          });
          setPausedStatus({
            currentAction: 'Review audit found unresolved inconsistencies',
            lastError: reason,
          });
          await recordHistory('PAUSED', '', reason);
          running = false;
          return;
        }
        correctionAttempts += 1;
        const first = audit.mismatches[0];
        setStatus({
          state: 'CORRECTING',
          currentAction: `Correcting ${first?.label || 'review mismatch'} in ${first?.section || 'the originating section'}`,
          lastError: first?.reason || '',
        });
        const sectionControl =
          findSectionControl(document, first?.section || '') ||
          findSectionControl(document, `Edit ${first?.section || ''}`) ||
          findBackControl(document);
        if (!sectionControl) {
          setStatus({
            state: 'VALIDATION_FAILED',
            currentAction: 'Unable to return to the originating application section',
            lastError: first?.reason || 'Review mismatch could not be corrected.',
          });
          setPausedStatus({
            currentAction: 'Unable to return to the originating application section',
            lastError: first?.reason || 'Review mismatch could not be corrected.',
          });
          running = false;
          return;
        }
        const beforeStage = activeApplicationStage(document);
        clickControl(sectionControl);
        await waitForStageChange(beforeStage, signature(answerableFields()));
        session.lastSignature = '';
        continue;
      }
      const submit = findSubmitControl(document);
      const ready = evaluateReadyToSubmit({
        reviewActive: reviewPageReady(document),
        submitVisible: Boolean(submit),
        auditPairCount: audit.pairs.length,
        mismatchCount: audit.mismatches.length,
        unresolvedRequired: 0,
        consentAuthorized: audit.consentAuthorized,
        sessionId: session.sessionId,
        verificationSessionId,
      });
      if (!prefs.automaticSubmission) {
        if (!ready.ok) {
          setPausedStatus({
            currentAction: ready.reason,
            lastError: ready.reason,
            blockingReason: ready.reason,
            workflowStage: detectActiveStage(document).label || detectActiveStage(document).kind,
          });
          recordStartDiagnostic({
            documentId: currentDocumentId(),
            sessionId: session.sessionId,
            previousState: 'REVIEWING',
            newState: 'PAUSED',
            workflowStage: 'Review',
            evidence: detectActiveStage(document).evidence,
            discoveredFields: status.detectedFields,
            resolvedFields: resolvedCount,
            verifiedFields: completedFields,
            navigationDecision: 'hold-before-submit',
            blockingReason: ready.reason,
          });
          running = false;
          return;
        }
        suppressAutoStart = true;
        pendingManualStart = false;
        setStatus({
          state: 'READY_TO_SUBMIT',
          currentAction: READY_TO_SUBMIT_MESSAGE,
          progress: 100,
          blockingReason: '',
          workflowStage: 'Review',
        });
        recordStartDiagnostic({
          documentId: currentDocumentId(),
          sessionId: session.sessionId,
          previousState: 'REVIEWING',
          newState: 'READY_TO_SUBMIT',
          workflowStage: 'Review',
          evidence: detectActiveStage(document).evidence,
          discoveredFields: status.detectedFields,
          resolvedFields: resolvedCount,
          verifiedFields: completedFields,
          navigationDecision: 'ready-to-submit',
          blockingReason: '',
        });
        running = false;
        return;
      }
      if (!ready.ok && audit.pairs.length > 0) {
        setPausedStatus({
          currentAction: ready.reason,
          lastError: ready.reason,
          blockingReason: ready.reason,
        });
        running = false;
        return;
      }
      if (!submit) {
        setPausedStatus({ currentAction: 'Review passed, but no submit control was found' });
        running = false;
        return;
      }
      if (session.submitted) {
        setStatus({ state: 'FAILED', currentAction: 'Submission already attempted', lastError: 'Duplicate submit prevented' });
        await recordHistory('UNCONFIRMED', '', 'Duplicate submit prevented');
        running = false;
        return;
      }
      setStatus({ state: 'SUBMITTING', currentAction: 'Submitting application' });
      session.submitted = true;
      clickControl(submit);
      await persist('SUBMITTING');
      await new Promise((resolve) => setTimeout(resolve, 800));
      setStatus({ state: 'CONFIRMING', currentAction: 'Verifying confirmation' });
      const after = detectConfirmation(document);
      if (after.confirmed) {
        completed = true;
        setStatus({ state: 'COMPLETED', currentAction: 'Submission confirmed', progress: 100 });
        await recordHistory('SUBMITTED', after.evidence);
      } else {
        setStatus({ state: 'FAILED', currentAction: 'Submission unconfirmed', lastError: 'UNCONFIRMED' });
        await recordHistory('UNCONFIRMED', '', 'Confirmation not detected');
      }
      running = false;
      return;
    }

    const submit = findSubmitControl(document);
    const next = findNextControl(document);
    if (submit && !next) {
      if (!prefs.automaticSubmission) {
        const reason = reviewPageReady(document)
          ? 'Review verification is incomplete for the current session.'
          : 'The final Review page is not active.';
        setPausedStatus({
          currentAction: reason,
          lastError: reason,
          blockingReason: reason,
          workflowStage: detectActiveStage(document).label || detectActiveStage(document).kind,
        });
        running = false;
        return;
      }
      if (session.submitted) {
        setStatus({ state: 'FAILED', currentAction: 'Submission already attempted', lastError: 'Duplicate submit prevented' });
        await recordHistory('UNCONFIRMED', '', 'Duplicate submit prevented');
        running = false;
        return;
      }
      setStatus({ state: 'SUBMITTING', currentAction: 'Submitting application' });
      session.submitted = true;
      clickControl(submit);
      await persist('SUBMITTING');
      await new Promise((resolve) => setTimeout(resolve, 800));
      setStatus({ state: 'CONFIRMING', currentAction: 'Verifying confirmation' });
      const after = detectConfirmation(document);
      if (after.confirmed) {
        completed = true;
        setStatus({ state: 'COMPLETED', currentAction: 'Submission confirmed', progress: 100 });
        await recordHistory('SUBMITTED', after.evidence);
      } else {
        setStatus({ state: 'FAILED', currentAction: 'Submission unconfirmed', lastError: 'UNCONFIRMED' });
        await recordHistory('UNCONFIRMED', '', 'Confirmation not detected');
      }
      running = false;
      return;
    }

    if (next) {
      const scannedBeforeNav = answerableFields();
      if (scannedBeforeNav.length === 0) {
        const reason = 'Navigation was blocked because no application fields were detected.';
        setStatus({
          state: 'SCAN_FAILED',
          currentAction: reason,
          lastError: reason,
          blockingReason: reason,
        });
        running = false;
        return;
      }
      const navStage = detectWorkflowStage(document, location.href);
      if (navStage.workflowStage !== 'APPLICATION_FORM_READY' && navStage.workflowStage !== 'RESUME_UPLOAD_SUCCEEDED') {
        setStatus({
          state: navStage.workflowStage === 'UNKNOWN' ? 'PAUSED' : navStage.workflowStage,
          currentAction: navStage.reason,
        });
        running = false;
        return;
      }
      if (pageLooksLikeExperience(document)) {
        const verifiedExperience = await verifyExperienceReconciliation(document);
        if (!verifiedExperience.ok) {
          setPausedStatus({
            currentAction: verifiedExperience.reason,
            lastError: verifiedExperience.reason,
            blockingReason: verifiedExperience.reason,
          });
          running = false;
          return;
        }
      }
      if (requiredConsentTargets(document).some((target) => !target.checked)) {
        awaitingManualConsent = true;
        setPausedStatus({
          currentAction: 'Waiting for manual consent. Check the required terms to continue.',
          lastError: 'Required consent is unchecked.',
          blockingReason: 'Employer terms have not been authorized. Check the required consent box to continue.',
        });
        running = false;
        return;
      }
      if (requiredConsentsSatisfied(document)) {
        const targets = requiredConsentTargets(document);
        recordSessionConsent(targets);
        await persistAuthorizedConsents(targets);
        awaitingManualConsent = false;
      }
      const errors = blockingValidationErrors(document);
      if (requiredResumeMissing(document)) {
        setStatus({
          state: 'WAITING_FOR_RESUME_UPLOAD',
          currentAction: 'Waiting for CV',
          blockingReason: 'A required Resume/CV attachment is missing.',
        });
        running = false;
        return;
      }
      const pendingRequired = [
        ...answerableFields().filter(
          (field) =>
            (field.required || errorMentionsField(errors, field)) &&
            (!hasMeaningfulValue(field.current_value) ||
              !fieldIsSatisfied(document, field) ||
              field.validation_status === 'invalid' ||
              errorMentionsField(errors, field)),
        ),
        ...scanDocument(document).filter(
          (field) =>
            field.field_type === 'file' &&
            requiredResumeMissing(document) &&
            field.required &&
            !/additional attachment|optional attachment|cover letter/i.test(field.question_text) &&
            !fieldIsSatisfied(document, field),
        ),
      ];
      const errorSignature = [...pendingRequired.map((field) => field.question_text), ...errors].sort().join('|');
      const portfolioReady = await portfolioWebsiteSatisfied(document);
      if (pendingRequired.length > 0 || errors.length > 0 || !portfolioReady) {
        if (errorSignature && errorSignature === lastNavErrorSignature) {
          setPausedStatus({
            currentAction: 'Stopped navigation until required fields are valid',
            lastError: [...pendingRequired.map((field) => field.question_text), ...errors, ...(portfolioReady ? [] : ['Portfolio website'])].join(', '),
          });
          running = false;
          return;
        }
        lastNavErrorSignature = errorSignature;
        navRetries += 1;
        if (navRetries > MAX_NAV_RETRIES) {
          setPausedStatus({
            currentAction: 'Stopped navigation until required fields are valid',
            lastError: [...pendingRequired.map((field) => field.question_text), ...errors, ...(portfolioReady ? [] : ['Portfolio website'])].join(', '),
          });
          running = false;
          return;
        }
        setStatus({
          state: 'RESOLVING_ERRORS',
          currentAction: 'Resolving validation errors before navigation',
          lastError: errors.join('; '),
        });
        continue;
      }
      lastNavErrorSignature = '';
      if (stopped || paused || generation !== sessionGeneration) {
        running = false;
        return;
      }
      const stageBefore = activeApplicationStage(document);
      if (lastClickedStage && lastClickedStage === stageBefore) {
        setPausedStatus({
          currentAction: 'Next was already clicked and the application stage did not change',
          lastError: stageBefore || 'The current application page did not advance.',
        });
        running = false;
        return;
      }
      setStatus({ state: 'NAVIGATING', currentAction: 'Navigating to next page' });
      const beforeNav = signature(answerableFields());
      clickControl(next);
      lastClickedStage = stageBefore;
      await persist('NAVIGATING');
      const changed = await waitForStageChange(stageBefore, beforeNav);
      session.lastSignature = '';
      if (!changed) {
        setPausedStatus({
          currentAction: 'Next did not change the application stage',
          lastError: stageBefore || 'The current application page did not advance.',
        });
        running = false;
        return;
      }
      lastClickedStage = '';
      continue;
    }

    if (!isFormSettled(document) && (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document) || !isFormHydrated(document))) {
      setStatus({
        state: 'WAITING_FOR_FORM_READY',
        currentAction: 'Waiting for form',
        blockingReason: 'Navigation controls are not ready yet.',
      });
      const ready = await waitForFormReady(document, {
        url: location.href,
        cancelled: () => stopped || paused || generation !== sessionGeneration,
      });
      if (ready === 'cancelled') {
        running = false;
        return;
      }
      if (ready === 'ready') {
        continue;
      }
    }
    setPausedStatus({ currentAction: 'No next or submit control found' });
    running = false;
    return;
  }

  setStatus({ state: 'FAILED', currentAction: 'Exceeded page or loop limits', lastError: 'Loop detection' });
  await recordHistory('FAILED', '', 'Loop detection');
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unexpected automation error.';
    setStatus({
      state: 'FAILED',
      currentAction: 'Automation error',
      lastError: detail,
    });
  } finally {
    running = false;
  }
}

async function maybeResumeAfterManualConsent(): Promise<void> {
  if (!awaitingManualConsent || stopped || running) {
    return;
  }
  if (!requiredConsentsSatisfied(document)) {
    return;
  }
  const targets = requiredConsentTargets(document);
  recordSessionConsent(targets);
  await persistAuthorizedConsents(targets);
  awaitingManualConsent = false;
  paused = false;
  pendingManualStart = true;
  suppressAutoStart = false;
  setStatus({
    paused: false,
    currentAction: 'Manual consent accepted. Resuming application.',
    blockingReason: '',
  });
  await startAutomation({ manual: true });
}

async function maybeAutoStart(): Promise<void> {
  if (paused) {
    await maybeResumeAfterManualConsent();
    return;
  }
  if (running || stopped || completed || suppressAutoStart || isAutomationBusy()) {
    return;
  }
  if (detectLoginWall(document)) {
    setStatus({ state: 'WAITING_FOR_LOGIN', currentAction: 'Waiting for manual login' });
    return;
  }
  if (detectCaptchaOrMfa(document)) {
    await runAutomationLoop(pendingManualStart ? { manual: true } : {});
    return;
  }
  const workflow = detectWorkflowStage(document, location.href);
  if (isResumeHoldStage(workflow.workflowStage)) {
    setStatus({ state: workflow.workflowStage as AutomationState, currentAction: workflow.reason });
    return;
  }
  if (workflow.workflowStage === 'RESUME_UPLOAD_SUCCEEDED') {
    if (pendingManualStart) {
      await runAutomationLoop({ manual: true });
      return;
    }
    const prefs = await getAutomationPrefs().catch(() => null);
    if (!prefs?.automaticApplication) {
      setStatus({
        state: 'RESUME_UPLOAD_SUCCEEDED',
        currentAction: 'Resume uploaded successfully. Start / Resume Application to continue.',
      });
      return;
    }
    if (!(await isOriginAuthorized(location.origin))) {
      setStatus({
        state: 'IDLE',
        currentAction: 'Authorize this application with Start / Resume Application',
      });
      return;
    }
    await runAutomationLoop();
    return;
  }
  if (pendingManualStart) {
    await runAutomationLoop({ manual: true });
    return;
  }
  const prefs = await getAutomationPrefs().catch(() => null);
  if (!prefs?.automaticApplication) {
    return;
  }
  if (!(await isOriginAuthorized(location.origin))) {
    setStatus({
      state: 'IDLE',
      currentAction: 'Authorize this application with Start / Resume Application',
    });
    return;
  }
  if (detectCaptchaOrMfa(document)) {
    await runAutomationLoop();
    return;
  }
  const form = detectApplicationForm(document, location.href);
  if (!form.detected) {
    if (looksLikePendingApplication(document, location.href) || hasLoadingIndicator(document)) {
      setStatus({
        state: 'WAITING_FOR_FORM_READY',
        currentAction: 'Waiting for form',
        blockingReason: 'The application form is still loading.',
      });
      await runAutomationLoop(pendingManualStart ? { manual: true } : {});
      return;
    }
    setStatus({ state: 'IDLE', currentAction: form.reason });
    return;
  }
  await runAutomationLoop();
}

export function watchApplicationForm(): void {
  installUserControlGuards(document);
  const schedule = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    if (watchTimer !== undefined) {
      window.clearTimeout(watchTimer);
    }
    watchTimer = window.setTimeout(() => {
      watchTimer = undefined;
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        void maybeAutoStart();
      }
    }, WATCH_DEBOUNCE_MS);
  };

  schedule();
  window.addEventListener('popstate', schedule);
  window.addEventListener('hashchange', schedule);
  document.addEventListener(
    'change',
    () => {
      if (awaitingManualConsent) {
        void maybeResumeAfterManualConsent();
      }
    },
    true,
  );
  const root = document.documentElement ?? document.body;
  if (root) {
    const observer = new MutationObserver(() => {
      schedule();
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true });
  }
}
