import { detectPlatformInDocument } from '../adapters/registry';
import { detectLoginWall, scanDocument } from '../scanner/formScanner';
import { detectActiveStage } from './stageDetection';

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
  /my information|my experience|personal (details|information)|contact information|application questions|work experience|voluntary disclosure|review( your)? application|^review$|job application|candidate home/i;
const FORM_FIELD_HINTS =
  /first name|last name|legal name|email|phone|city|how did you hear|previously worked|authorized to work|years of experience|company|job title|degree|school|university|field of study|role description|location/i;
const LATER_APPLICATION_PAGE =
  /my information|my experience|application questions|voluntary disclosure|review( your)? application|^review$/i;
const RESUME_UPLOAD_HINTS =
  /upload (your )?(resume|cv)|resume\/cv|attach (your )?(resume|cv)|drop (your )?(resume|cv|files)|select files|choose file/i;
const APPLICATION_CHOICE_HINTS =
  /start your application|apply manually|use my last application|autofill with resume/i;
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
  const detected = detectActiveStage(doc);
  if (detected.kind !== 'unknown' && detected.label) {
    return detected.label.slice(0, 120);
  }
  const headings = Array.from(doc.querySelectorAll('[data-automation-id="pageHeaderTitleText"], h2,h3,h1'));
  const visibleHeadings = headings
    .filter(visible)
    .filter((heading) => !heading.closest('nav, [data-automation-id="progressBar"], [aria-label*="progress" i]'))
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

function isLaterApplicationPage(heading: string, text: string): boolean {
  return LATER_APPLICATION_PAGE.test(heading) || LATER_APPLICATION_PAGE.test(text.slice(0, 240));
}

function visibleButtons(doc: Document): HTMLElement[] {
  return Array.from(doc.querySelectorAll('button, [role="button"], a[role="button"]')).filter(visible) as HTMLElement[];
}

function buttonLabel(el: Element): string {
  return ((el as HTMLElement).innerText || el.textContent || el.getAttribute('aria-label') || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isApplicationChoiceModal(doc: Document): boolean {
  const labels = visibleButtons(doc).map(buttonLabel);
  const hasAutofill = labels.some((label) => /^autofill with resume$/i.test(label));
  const hasManual = labels.some((label) => /apply manually|apply manually/i.test(label));
  const hasLast = labels.some((label) => /use my last application/i.test(label));
  const hasFile = Array.from(doc.querySelectorAll('input[type="file"]')).some(visible);
  const hasDropzone = Array.from(
    doc.querySelectorAll('[data-automation-id*="file-upload"], [data-automation-id*="dropzone"], [data-automation-id*="resumeUpload"]'),
  ).some(visible);
  return (hasAutofill && (hasManual || hasLast) && !hasFile && !hasDropzone) ||
    (APPLICATION_CHOICE_HINTS.test(visibleHeading(doc)) && hasAutofill && !hasFile && !hasDropzone);
}

function hasActualUploadControls(doc: Document): boolean {
  const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]'));
  if (
    fileInputs.some((input) => {
      const section = input.closest('[data-step="upload"], [data-automation-id="applyFlow"], [data-automation-id*="file-upload"], section, label, div');
      const context = `${input.getAttribute('aria-label') || ''} ${input.getAttribute('name') || ''} ${input.id || ''} ${section?.textContent || ''}`;
      return /resume|cv|curriculum|upload/i.test(context) && (visible(input) || Boolean(section && visible(section)));
    })
  ) {
    return true;
  }
  return Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="file-upload"], [data-automation-id*="resumeUpload"], [data-automation-id*="dropzone"], [aria-label*="upload resume" i], [aria-label*="upload cv" i]',
    ),
  ).some(visible);
}

function hasResumeUploadSignals(doc: Document, text: string, heading = ''): boolean {
  if (isApplicationChoiceModal(doc)) {
    return false;
  }
  if (isLaterApplicationPage(heading, text) && hasUploadedFileEvidence(doc, text)) {
    return false;
  }
  if (requiredResumeMissing(doc)) {
    return true;
  }
  if (isLaterApplicationPage(heading, text) && !/upload (your )?(resume|cv)/i.test(heading)) {
    return false;
  }
  if (!hasActualUploadControls(doc)) {
    return false;
  }
  if (RESUME_UPLOAD_HINTS.test(text) || /upload (your )?(resume|cv)|autofill with resume/i.test(heading)) {
    return true;
  }
  return hasActualUploadControls(doc);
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
    const automation = `${button.getAttribute('data-automation-id') || ''} ${button.id || ''}`.toLowerCase();
    return (
      /^(next|continue|save and continue|save & continue|proceed)$/i.test(text) ||
      /pagefooternextbutton|bottom-navigation-next-button|nextbutton/.test(automation)
    );
  });
}

function optionalAttachmentContext(el: Element): boolean {
  const context = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('name') || ''} ${el.id || ''} ${
    el.closest('[data-section], section, [data-automation-id^="formField-"], div')?.textContent?.slice(0, 120) || ''
  }`;
  return /additional attachment|optional attachment|cover letter/i.test(context);
}

export function hasUploadedFileEvidence(doc: Document, text = ''): boolean {
  const page = text || pageText(doc);
  const fileInputs = Array.from(doc.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
  if (fileInputs.some((input) => !optionalAttachmentContext(input) && (input.files?.length || 0) > 0)) {
    return true;
  }
  const uploadedNodes = Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="file-upload-item"], [data-automation-id*="uploadedFile"], .uploaded-file, .file-name, [data-automation-id*="resume"] [data-automation-id*="attachment"]',
    ),
  );
  if (uploadedNodes.some((node) => visible(node) && UPLOADED_FILE_NAME.test(node.textContent || '') && !optionalAttachmentContext(node))) {
    return true;
  }
  const resumeHeadings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,label,[data-automation-id="formLabel"]')).filter(
    (heading) => visible(heading) && /resume\s*\/\s*cv|resume|curriculum vitae/i.test((heading.textContent || '').replace(/\s+/g, ' ').trim()) && !/additional|optional|cover letter/i.test(heading.textContent || ''),
  );
  if (resumeHeadings.some((heading) => UPLOADED_FILE_NAME.test(heading.parentElement?.textContent || ''))) {
    return true;
  }
  return UPLOADED_FILE_NAME.test(page) && /resume|cv|curriculum/i.test(page);
}

export function requiredResumeMissing(doc: Document): boolean {
  const heading = visibleHeading(doc);
  const text = pageText(doc);
  const stage = detectActiveStage(doc);
  const onExperience = stage.kind === 'my_experience' || /my experience/i.test(heading);
  if (!onExperience) {
    return false;
  }
  if (hasUploadedFileEvidence(doc, text)) {
    return false;
  }
  const resumeHeading = Array.from(doc.querySelectorAll('h2,h3,h4,legend,label,[data-automation-id="formLabel"]')).some(
    (node) => visible(node) && /resume\s*\/\s*cv|^resume$|^cv$/i.test((node.textContent || '').replace(/\s+/g, ' ').trim()),
  );
  const requiredFile = Array.from(doc.querySelectorAll('input[type="file"]')).some((input) => {
    if (optionalAttachmentContext(input)) {
      return false;
    }
    const context = `${input.getAttribute('aria-label') || ''} ${input.id || ''} ${input.closest('section, div, [data-section]')?.textContent?.slice(0, 120) || ''}`;
    return /resume|cv|curriculum/i.test(context) || input.hasAttribute('required') || input.getAttribute('aria-required') === 'true';
  });
  const dropzone = Array.from(doc.querySelectorAll('[data-automation-id*="file-upload"], [data-automation-id*="dropzone"]')).some(
    (node) => visible(node) && /resume|cv/i.test(node.textContent || '') && !optionalAttachmentContext(node),
  );
  return resumeHeading || requiredFile || dropzone;
}

export function fileFieldSatisfied(doc: Document, fieldQuestion: string, required: boolean): boolean {
  if (/additional attachment|optional attachment|cover letter/i.test(fieldQuestion)) {
    return true;
  }
  if (!required && !/resume|cv|curriculum/i.test(fieldQuestion)) {
    return true;
  }
  return hasUploadedFileEvidence(doc);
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

  if (isApplicationChoiceModal(doc) && !formVisible) {
    return {
      detected: false,
      stage: heading || 'Start Your Application',
      workflowStage: 'UNKNOWN',
      fieldCount: 0,
      reason: 'Waiting for the application start choice. Autofill with Resume is not an upload page by itself.',
    };
  }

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

  if (requiredResumeMissing(doc)) {
    return {
      detected: false,
      stage: 'WAITING_FOR_RESUME_UPLOAD',
      workflowStage: 'WAITING_FOR_RESUME_UPLOAD',
      fieldCount: answerable.length,
      reason: 'A required Resume/CV attachment is missing. Waiting for the user to upload it.',
    };
  }

  if (!formVisible && hasResumeUploadSignals(doc, text, heading)) {
    return {
      detected: false,
      stage: 'WAITING_FOR_RESUME_UPLOAD',
      workflowStage: 'WAITING_FOR_RESUME_UPLOAD',
      fieldCount: 0,
      reason: 'Waiting for the user to upload a resume to the employer portal.',
    };
  }

  const hinted = APPLICATION_HINTS.test(text) || platform.isApplicationPage;
  const activeStage = detectActiveStage(doc);
  const reviewOrDisclosure =
    activeStage.kind === 'voluntary_disclosures' ||
    activeStage.reviewActive ||
    /voluntary disclosure|review( your)? application|^review$/i.test(heading);
  const editableApplicationStage =
    activeStage.kind === 'my_information' ||
    activeStage.kind === 'my_experience' ||
    activeStage.kind === 'application_questions' ||
    activeStage.kind === 'voluntary_disclosures' ||
    (activeStage.editableForm && activeStage.hasNext);
  if (formVisible || reviewOrDisclosure || editableApplicationStage || (hinted && answerable.length >= 1) || answerable.length >= 3) {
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
