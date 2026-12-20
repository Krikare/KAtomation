import { detectPlatformInDocument } from '../adapters/registry';
import { detectLoginWall, scanDocument } from '../scanner/formScanner';

export type WorkflowStage =
  | 'WAITING_FOR_LOGIN'
  | 'WAITING_FOR_RESUME_UPLOAD'
  | 'RESUME_UPLOAD_IN_PROGRESS'
  | 'RESUME_UPLOAD_SUCCEEDED'
  | 'WAITING_FOR_PORTAL_RESUME_PROCESSING'
  | 'APPLICATION_FORM_READY'
  | 'UNKNOWN';

export interface ApplicationFormState {
  detected: boolean;
  stage: string;
  workflowStage: WorkflowStage;
  fieldCount: number;
  reason: string;
}

const APPLICATION_HINTS =
  /my information|personal (details|information)|contact information|application questions|work experience|voluntary disclosure|review( your)? application|^review$|job application|candidate home/i;
const FORM_FIELD_HINTS =
  /first name|last name|legal name|email|phone|city|how did you hear|previously worked|authorized to work|years of experience/i;
const RESUME_UPLOAD_HINTS =
  /upload (your )?(resume|cv)|autofill with resume|resume\/cv|attach (your )?(resume|cv)|drop (your )?(resume|cv|files)|select files|choose file/i;
const RESUME_UPLOAD_IN_PROGRESS_HINTS =
  /uploading (your )?(resume|cv|file)|upload in progress|sending (your )?(resume|cv)|please wait.{0,24}upload/i;
const RESUME_UPLOAD_SUCCESS_HINTS =
  /successfully uploaded!?|upload(ed)? successfully|upload complete|resume uploaded|cv uploaded|file uploaded successfully/i;
const RESUME_PROCESSING_HINTS =
  /processing (your )?(resume|cv)|parsing (your )?(resume|cv)|extracting (resume|cv)|please wait.{0,40}(resume|cv|process)|(resume|cv).{0,24}(processing|parsing)/i;
const UPLOADED_FILE_NAME = /\b[\w.-]+\.(pdf|docx?|rtf|txt)\b/i;
const PLACEHOLDER_VALUES =
  /^(select|select\.\.\.|select one|choose|choose\.\.\.|search|type to search|--|-|n\/a|0 items selected)$/i;

function visible(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    const html = current as HTMLElement;
    if (html.hidden || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = typeof window !== 'undefined' ? window.getComputedStyle(html) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) {
      return false;
    }
    current = current.parentElement;
  }
  return true;
}

function visibleHeading(doc: Document): string {
  const headings = Array.from(doc.querySelectorAll('h1,h2,h3,[data-automation-id="progressBarActiveStep"],[aria-current="step"]'));
  const visibleHeadings = headings
    .filter(visible)
    .map((heading) => (heading.textContent || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const stageHeading = visibleHeadings.find(
    (text) =>
      APPLICATION_HINTS.test(text) ||
      RESUME_UPLOAD_HINTS.test(text) ||
      RESUME_PROCESSING_HINTS.test(text) ||
      RESUME_UPLOAD_SUCCESS_HINTS.test(text),
  );
  return (stageHeading || visibleHeadings[0] || '').slice(0, 120);
}

function visibleBodyText(doc: Document): string {
  const inner = doc.body?.innerText;
  if (typeof inner === 'string' && inner.trim()) {
    return inner;
  }
  const parts: string[] = [];
  const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_ELEMENT);
  let current = walker.currentNode as Element | null;
  while (current) {
    if (visible(current) && current.childElementCount === 0) {
      const text = (current.textContent || '').replace(/\s+/g, ' ').trim();
      if (text) {
        parts.push(text);
      }
    }
    current = walker.nextNode() as Element | null;
  }
  return parts.join(' ');
}

function pageText(doc: Document): string {
  return `${visibleHeading(doc)} ${visibleBodyText(doc).slice(0, 6000)}`;
}

function hasResumeUploadSignals(doc: Document, text: string): boolean {
  if (RESUME_UPLOAD_HINTS.test(text)) {
    return true;
  }
  const uploadNodes = Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="file-upload"], [data-automation-id*="resumeUpload"], [data-automation-id="applyManually"], [aria-label*="resume" i], [aria-label*="upload resume" i], [aria-label*="upload cv" i]',
    ),
  );
  if (uploadNodes.some((node) => visible(node))) {
    return true;
  }
  const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]'));
  return fileInputs.some((input) => {
    const section = input.closest('[data-step="upload"], [data-automation-id="applyFlow"], section, label, div');
    const context = `${input.getAttribute('aria-label') || ''} ${input.getAttribute('name') || ''} ${input.id || ''} ${section?.textContent || ''}`;
    const sectionVisible = Boolean(section && visible(section));
    return /resume|cv|curriculum/i.test(context) && (visible(input) || sectionVisible);
  });
}

function nextButtonEnabled(doc: Document): boolean {
  const buttons = Array.from(doc.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]'));
  return buttons.some((button) => {
    if (!visible(button)) {
      return false;
    }
    const html = button as HTMLButtonElement;
    if (html.disabled || button.getAttribute('aria-disabled') === 'true') {
      return false;
    }
    const text = ((html.innerText || button.textContent || button.getAttribute('aria-label') || '') as string)
      .replace(/\s+/g, ' ')
      .trim();
    return /^(next|continue|save and continue|save & continue|proceed)$/i.test(text);
  });
}

function hasUploadedFileEvidence(doc: Document, text: string): boolean {
  const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
  if (fileInputs.some((input) => (input.files?.length || 0) > 0)) {
    return true;
  }
  if (UPLOADED_FILE_NAME.test(text)) {
    return true;
  }
  const uploadedNodes = Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="file-upload-item"], [data-automation-id*="uploadedFile"], [data-automation-id*="attachment"], .uploaded-file, .file-name',
    ),
  );
  return uploadedNodes.some((node) => visible(node) && Boolean((node.textContent || '').trim()));
}

export function hasResumeUploadSuccessEvidence(doc: Document): boolean {
  const text = pageText(doc);
  return RESUME_UPLOAD_SUCCESS_HINTS.test(text) && hasUploadedFileEvidence(doc, text) && nextButtonEnabled(doc);
}

function hasVisibleApplicationFields(doc: Document): boolean {
  const fields = scanDocument(doc).filter((field) => field.field_type !== 'file' && field.visibility);
  if (fields.some((field) => FORM_FIELD_HINTS.test(field.question_text))) {
    return true;
  }
  if (APPLICATION_HINTS.test(visibleHeading(doc)) && fields.length >= 1) {
    return true;
  }
  return fields.length >= 2 && APPLICATION_HINTS.test(pageText(doc));
}

export function hasMeaningfulValue(value: string): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && !PLACEHOLDER_VALUES.test(trimmed);
}

export function detectWorkflowStage(doc: Document, url = ''): ApplicationFormState {
  if (detectLoginWall(doc)) {
    return {
      detected: false,
      stage: 'WAITING_FOR_LOGIN',
      workflowStage: 'WAITING_FOR_LOGIN',
      fieldCount: 0,
      reason: 'Waiting for manual login.',
    };
  }

  const fields = scanDocument(doc);
  const answerable = fields.filter((field) => field.field_type !== 'file');
  const pageUrl = url || doc.location?.href || '';
  const platform = detectPlatformInDocument(doc, pageUrl);
  const text = pageText(doc);
  const heading = visibleHeading(doc);
  const formVisible = hasVisibleApplicationFields(doc);

  if (!formVisible && RESUME_PROCESSING_HINTS.test(text)) {
    return {
      detected: false,
      stage: 'WAITING_FOR_PORTAL_RESUME_PROCESSING',
      workflowStage: 'WAITING_FOR_PORTAL_RESUME_PROCESSING',
      fieldCount: 0,
      reason: 'Waiting for the employer portal to finish processing the uploaded resume.',
    };
  }

  if (!formVisible && RESUME_UPLOAD_IN_PROGRESS_HINTS.test(text) && !hasResumeUploadSuccessEvidence(doc)) {
    return {
      detected: false,
      stage: 'RESUME_UPLOAD_IN_PROGRESS',
      workflowStage: 'RESUME_UPLOAD_IN_PROGRESS',
      fieldCount: 0,
      reason: 'Waiting for the resume upload to finish.',
    };
  }

  if (!formVisible && hasResumeUploadSuccessEvidence(doc)) {
    return {
      detected: false,
      stage: 'RESUME_UPLOAD_SUCCEEDED',
      workflowStage: 'RESUME_UPLOAD_SUCCEEDED',
      fieldCount: 0,
      reason: 'Resume uploaded successfully. Continuing to the application form.',
    };
  }

  if (!formVisible && hasResumeUploadSignals(doc, text)) {
    return {
      detected: false,
      stage: 'WAITING_FOR_RESUME_UPLOAD',
      workflowStage: 'WAITING_FOR_RESUME_UPLOAD',
      fieldCount: 0,
      reason: 'Waiting for the user to upload a resume to the employer portal.',
    };
  }

  const hinted = APPLICATION_HINTS.test(text) || platform.isApplicationPage;
  if (formVisible || (hinted && answerable.length >= 1) || answerable.length >= 3) {
    return {
      detected: true,
      stage: heading || 'APPLICATION_FORM_READY',
      workflowStage: 'APPLICATION_FORM_READY',
      fieldCount: answerable.length,
      reason: platform.isApplicationPage
        ? platform.reason
        : 'Application form fields were detected on this page.',
    };
  }

  return {
    detected: false,
    stage: heading || 'UNKNOWN',
    workflowStage: 'UNKNOWN',
    fieldCount: answerable.length,
    reason: 'No application form is currently visible.',
  };
}

export function detectApplicationForm(doc: Document, url = ''): ApplicationFormState {
  return detectWorkflowStage(doc, url);
}
