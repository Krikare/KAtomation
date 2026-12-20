import { detectPlatformInDocument } from '../adapters/registry';
import { detectLoginWall, scanDocument } from '../scanner/formScanner';

export interface ApplicationFormState {
  detected: boolean;
  stage: string;
  fieldCount: number;
  reason: string;
}

const APPLICATION_HINTS =
  /my information|personal (details|information)|contact information|application questions|work experience|voluntary disclosure|review( your)? application|job application|candidate home|apply for this job/i;
const PLACEHOLDER_VALUES = /^(select|select\.\.\.|choose|choose\.\.\.|--|-|n\/a)$/i;

function visibleHeading(doc: Document): string {
  const headings = Array.from(doc.querySelectorAll('h1,h2,h3,[data-automation-id="progressBarActiveStep"],[aria-current="step"]'));
  for (const heading of headings) {
    const html = heading as HTMLElement;
    if (html.hidden || html.getAttribute('aria-hidden') === 'true') {
      continue;
    }
    const style = typeof window !== 'undefined' ? window.getComputedStyle(html) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) {
      continue;
    }
    const text = (heading.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) {
      return text.slice(0, 120);
    }
  }
  return '';
}

export function hasMeaningfulValue(value: string): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && !PLACEHOLDER_VALUES.test(trimmed);
}

export function detectApplicationForm(doc: Document, url = ''): ApplicationFormState {
  if (detectLoginWall(doc)) {
    return {
      detected: false,
      stage: 'login',
      fieldCount: 0,
      reason: 'Waiting for manual login.',
    };
  }

  const fields = scanDocument(doc);
  const answerable = fields.filter((field) => field.field_type !== 'file');
  const fileFields = fields.filter((field) => field.field_type === 'file');
  const pageUrl = url || doc.location?.href || '';
  const platform = detectPlatformInDocument(doc, pageUrl);
  const text = `${visibleHeading(doc)} ${(doc.body?.innerText || '').slice(0, 5000)}`;
  const hinted = APPLICATION_HINTS.test(text) || platform.isApplicationPage;
  const stage = visibleHeading(doc) || (platform.isApplicationPage ? 'application' : 'unknown');

  if (answerable.length === 0 && fileFields.length > 0) {
    return {
      detected: false,
      stage: 'cv_upload',
      fieldCount: 0,
      reason: 'Resume upload is handled by the employer portal. Waiting for the application form.',
    };
  }

  if (platform.isApplicationPage || (hinted && answerable.length >= 1) || answerable.length >= 3) {
    return {
      detected: true,
      stage,
      fieldCount: answerable.length,
      reason: platform.isApplicationPage
        ? platform.reason
        : 'Application form fields were detected on this page.',
    };
  }

  return {
    detected: false,
    stage,
    fieldCount: answerable.length,
    reason: 'No application form is currently visible.',
  };
}
