import { recordFieldDiagnostic } from './diagnostics';
import { detectControlKind } from './controlDispatcher';
import {
  blockingValidationErrors,
  collectValidationErrors,
  errorMentionsField,
  fieldIsSatisfied,
  fillField,
  findFieldElement,
} from './filler';
import { detectApplicationForm, detectWorkflowStage, hasMeaningfulValue } from './formDetector';
import {
  clickControl,
  detectConfirmation,
  findNextControl,
  findSubmitControl,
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
import { ensureMissingExperienceRecords } from './experienceReconcile';

const MAX_LOOPS = 12;
const MAX_PAGES = 10;
const MAX_NAV_RETRIES = 2;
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
let watchTimer: number | undefined;
let session: SessionPayload = {
  sessionId: `sess_${Date.now()}`,
  cvId: '',
  submitted: false,
  loops: 0,
  pages: 0,
  lastSignature: '',
};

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

async function waitForApplicationForm(timeoutMs = 8000): Promise<boolean> {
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

function signature(fields: ScannedField[]): string {
  return fields.map((field) => `${field.field_id}:${field.current_value}:${field.validation_status}`).join('|');
}

function answerableFields(): ScannedField[] {
  return scanDocument(document).filter((field) => field.field_type !== 'file');
}

async function resolveFields(fields: ScannedField[], job: { company: string; title: string; text: string }): Promise<AnswerDecision[]> {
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
      cv_id: session.cvId,
    }),
  });
  return payload.decisions;
}

async function recordHistory(statusValue: string, confirmation = '', errors = ''): Promise<void> {
  const job = extractJobText(document);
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
    completed = false;
    suppressAutoStart = false;
    pendingManualStart = true;
    setStatus({ paused: false, lastError: '', currentAction: 'Starting automation...' });
    await authorizeOrigin(location.origin);
  }
  await runAutomationLoop({ manual: Boolean(options.manual) });
}

export async function runAutomationLoop(options: { manual?: boolean } = {}): Promise<void> {
  if (running || completed) {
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
  if (isResumeHoldStage(workflow.workflowStage)) {
    setStatus({
      state: workflow.workflowStage as AutomationState,
      currentAction: workflow.reason,
    });
    running = false;
    return;
  }
  if (workflow.workflowStage === 'RESUME_UPLOAD_SUCCEEDED') {
    const advanced = await advanceAfterSuccessfulResumeUpload();
    if (!advanced) {
      running = false;
      return;
    }
  }

  const form = detectApplicationForm(document, location.href);
  if (!form.detected) {
    setStatus({
      state: 'IDLE',
      currentAction: form.reason,
    });
    running = false;
    return;
  }
  setStatus({ state: 'APPLICATION_FORM_READY', currentAction: 'Application form is ready' });

  const duplicate = await backendJson<{ duplicate: unknown }>('/v1/history/duplicate-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ job_url: location.href, company_name: extractJobText(document).company, job_title: extractJobText(document).title }),
  }).catch(() => ({ duplicate: null }));
  if (duplicate.duplicate) {
    setPausedStatus({ currentAction: 'Possible duplicate application' });
    running = false;
    return;
  }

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
    const job = extractJobText(document);
    const stage = detectApplicationForm(document, location.href);
    setStatus({
      state: 'AUTOMATION_ACTIVE',
      company: job.company,
      jobTitle: job.title,
      currentAction: `Analyzing ${stage.stage || 'application form'}`,
    });
    await persist('ANALYZING_JOB');

    let completedFields = 0;
    for (let loop = 0; loop < MAX_LOOPS && !stopped; loop += 1) {
      session.loops = loop;
      await waitIfPaused();
      if (stopped || paused || generation !== sessionGeneration) {
        running = false;
        return;
      }
      setStatus({ state: 'SCANNING_FIELDS', currentAction: 'Scanning application fields' });
      await ensureMissingExperienceRecords(document);
      const fields = answerableFields();
      setStatus({ detectedFields: fields.length, progress: Math.min(90, 10 + page * 10 + loop * 5) });
      await persist('SCANNING_FIELDS');

      const sig = signature(fields);
      if (sig && sig === session.lastSignature && loop > 0) {
        break;
      }
      session.lastSignature = sig;

      setStatus({ state: 'RESOLVING_ANSWERS', currentAction: 'Resolving unanswered questions' });
      const decisions = await resolveFields(fields, job);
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
      if (errors.length === 0 && unresolvedRequired.length === 0 && emptyRequired.length === 0) {
        navRetries = 0;
        lastNavErrorSignature = '';
        break;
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
        setPausedStatus({
          currentAction: 'Required question needs a verified answer',
          lastError: unresolvedRequired.map((item) => item.field_id).join(', '),
        });
        await recordHistory('PAUSED', '', 'Unresolved required questions');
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

    const submit = findSubmitControl(document);
    const next = findNextControl(document);
    if (submit && !next) {
      setStatus({ state: 'REVIEWING', currentAction: 'Reviewing application' });
      if (!prefs.automaticSubmission) {
        suppressAutoStart = true;
        pendingManualStart = false;
        setStatus({ state: 'READY_TO_SUBMIT', currentAction: 'Ready to submit; automatic submission is off' });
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
      const navStage = detectWorkflowStage(document, location.href);
      if (navStage.workflowStage !== 'APPLICATION_FORM_READY' && navStage.workflowStage !== 'RESUME_UPLOAD_SUCCEEDED') {
        setStatus({
          state: navStage.workflowStage === 'UNKNOWN' ? 'PAUSED' : navStage.workflowStage,
          currentAction: navStage.reason,
        });
        running = false;
        return;
      }
      const errors = blockingValidationErrors(document);
      const pendingRequired = answerableFields().filter(
        (field) =>
          (field.required || errorMentionsField(errors, field)) &&
          (!hasMeaningfulValue(field.current_value) ||
            !fieldIsSatisfied(document, field) ||
            field.validation_status === 'invalid' ||
            errorMentionsField(errors, field)),
      );
      const errorSignature = [...pendingRequired.map((field) => field.question_text), ...errors].sort().join('|');
      if (pendingRequired.length > 0 || errors.length > 0) {
        if (errorSignature && errorSignature === lastNavErrorSignature) {
          setPausedStatus({
            currentAction: 'Stopped navigation until required fields are valid',
            lastError: [...pendingRequired.map((field) => field.question_text), ...errors].join(', '),
          });
          running = false;
          return;
        }
        lastNavErrorSignature = errorSignature;
        navRetries += 1;
        if (navRetries > MAX_NAV_RETRIES) {
          setPausedStatus({
            currentAction: 'Stopped navigation until required fields are valid',
            lastError: [...pendingRequired.map((field) => field.question_text), ...errors].join(', '),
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
      setStatus({ state: 'NAVIGATING', currentAction: 'Navigating to next page' });
      const beforeNav = signature(answerableFields());
      clickControl(next);
      await persist('NAVIGATING');
      await waitForFieldChange(beforeNav);
      session.lastSignature = '';
      continue;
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

async function maybeAutoStart(): Promise<void> {
  if (running || stopped || completed || paused || suppressAutoStart || isAutomationBusy()) {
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
  const root = document.documentElement ?? document.body;
  if (root) {
    const observer = new MutationObserver(() => {
      schedule();
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true });
  }
}
