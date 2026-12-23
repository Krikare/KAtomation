export type ActiveStageKind =
  | 'resume_upload'
  | 'my_information'
  | 'my_experience'
  | 'application_questions'
  | 'voluntary_disclosures'
  | 'review'
  | 'unknown';

export interface ActiveStageDetection {
  kind: ActiveStageKind;
  label: string;
  evidence: string[];
  editableForm: boolean;
  hasNext: boolean;
  hasSubmit: boolean;
  reviewActive: boolean;
}

const STAGE_LABELS: Record<Exclude<ActiveStageKind, 'unknown'>, string> = {
  resume_upload: 'Autofill with Resume',
  my_information: 'My Information',
  my_experience: 'My Experience',
  application_questions: 'Application Questions',
  voluntary_disclosures: 'Voluntary Disclosures',
  review: 'Review',
};

const PAGE_CONTAINERS: Array<{ kind: ActiveStageKind; selector: string }> = [
  { kind: 'my_information', selector: '[data-automation-id="contactInformationPage"], [data-automation-id="myInformationPage"], [data-step="info"]' },
  { kind: 'my_experience', selector: '[data-automation-id="myExperiencePage"], [data-step="experience"]' },
  { kind: 'application_questions', selector: '[data-automation-id="applicationQuestionsPage"], [data-step="questions"]' },
  {
    kind: 'voluntary_disclosures',
    selector: '[data-automation-id="voluntaryDisclosuresPage"], [data-automation-id="selfIdentificationPage"], [data-step="voluntary"]',
  },
  { kind: 'review', selector: '[data-automation-id="reviewPage"], [data-automation-id="reviewJobApplicationPage"], [data-step="review"], [data-review-audit]' },
  { kind: 'resume_upload', selector: '[data-step="upload"]' },
];

function textOf(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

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

function searchableDocuments(doc: Document): Document[] {
  const documents = [doc];
  for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      const child = frame.contentDocument;
      if (child) {
        documents.push(...searchableDocuments(child));
      }
    } catch {
      // Cross-origin frames are skipped.
    }
  }
  return documents;
}

function inProgressBar(el: Element): boolean {
  return Boolean(el.closest('nav, [data-automation-id="progressBar"], [aria-label*="progress" i], [data-jump]'));
}

function stageHits(text: string): number {
  const value = text.toLowerCase();
  return [
    /autofill with resume|upload (your )?(resume|cv)/.test(value),
    /my information|contact information/.test(value),
    /my experience/.test(value),
    /application questions/.test(value),
    /voluntary disclosure/.test(value),
    /\breview\b/.test(value),
  ].filter(Boolean).length;
}

export function classifyStageLabel(text: string): ActiveStageKind | null {
  const value = text.replace(/\s+/g, ' ').trim();
  if (!value || value.length > 80 || stageHits(value) !== 1) {
    return null;
  }
  const lower = value.toLowerCase();
  if (/autofill with resume|upload (your )?(resume|cv)/.test(lower)) {
    return 'resume_upload';
  }
  if (/my information|contact information/.test(lower)) {
    return 'my_information';
  }
  if (/my experience/.test(lower)) {
    return 'my_experience';
  }
  if (/application questions/.test(lower)) {
    return 'application_questions';
  }
  if (/voluntary disclosure/.test(lower)) {
    return 'voluntary_disclosures';
  }
  if (/^review( your application)?$/.test(lower) || /^review$/.test(lower)) {
    return 'review';
  }
  return null;
}

function visibleNext(doc: Document): boolean {
  return searchableDocuments(doc).some((current) =>
    Array.from(current.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')).some((button) => {
      if (!visible(button) || inProgressBar(button)) {
        return false;
      }
      const html = button as HTMLButtonElement;
      if (html.disabled || button.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      const text = textOf(button) || button.getAttribute('aria-label') || '';
      const automation = `${button.getAttribute('data-automation-id') || ''} ${button.id || ''}`.toLowerCase();
      return /^(next|continue|save and continue|save & continue|proceed)$/i.test(text) || /pagefooternextbutton|bottom-navigation-next-button|nextbutton/.test(automation);
    }),
  );
}

function visibleSubmit(doc: Document): boolean {
  return searchableDocuments(doc).some((current) =>
    Array.from(current.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')).some((button) => {
      if (!visible(button) || inProgressBar(button)) {
        return false;
      }
      const text = textOf(button) || button.getAttribute('aria-label') || '';
      return /submit application|final submit|^submit$|complete application/i.test(text);
    }),
  );
}

function editableFormVisible(doc: Document): boolean {
  return searchableDocuments(doc).some((current) =>
    Array.from(
      current.querySelectorAll(
        'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], [data-automation-id="multiselectInputContainer"], [data-automation-id="phone-device-type"], [data-uxi-widget-type="selectinput"]',
      ),
    ).some((el) => visible(el) && !inProgressBar(el)),
  );
}

function visibleContainerKind(doc: Document): { kind: ActiveStageKind; evidence: string } | null {
  for (const current of searchableDocuments(doc)) {
    for (const item of PAGE_CONTAINERS) {
      const node = Array.from(current.querySelectorAll(item.selector)).find((el) => visible(el));
      if (node) {
        return { kind: item.kind, evidence: `visible container ${item.selector}` };
      }
    }
  }
  return null;
}

function visibleHeadingKind(doc: Document): { kind: ActiveStageKind; label: string; evidence: string } | null {
  for (const current of searchableDocuments(doc)) {
    const headings = Array.from(
      current.querySelectorAll('[data-automation-id="pageHeaderTitleText"], h1, h2, h3'),
    ).filter((el) => visible(el) && !inProgressBar(el));
    for (const heading of headings) {
      const label = textOf(heading);
      const kind = classifyStageLabel(label);
      if (kind) {
        return { kind, label, evidence: `visible heading "${label}"` };
      }
    }
  }
  return null;
}

function activeProgressKind(doc: Document): { kind: ActiveStageKind; label: string; evidence: string } | null {
  for (const current of searchableDocuments(doc)) {
    const candidates = Array.from(
      current.querySelectorAll(
        '[data-automation-id="progressBarActiveStep"], [aria-current="step"], [aria-current="true"], [aria-current="page"]',
      ),
    ).filter((el) => visible(el));
    for (const node of candidates) {
      const label = textOf(node);
      const kind = classifyStageLabel(label);
      if (kind) {
        return { kind, label, evidence: `active progress step "${label}"` };
      }
    }
  }
  return null;
}

function earlierEditableStage(kind: ActiveStageKind): boolean {
  return kind === 'my_information' || kind === 'my_experience' || kind === 'application_questions' || kind === 'voluntary_disclosures';
}

export function detectActiveStage(doc: Document): ActiveStageDetection {
  const evidence: string[] = [];
  const hasNext = visibleNext(doc);
  const hasSubmit = visibleSubmit(doc);
  const editableForm = editableFormVisible(doc);
  const container = visibleContainerKind(doc);
  const heading = visibleHeadingKind(doc);
  const progress = activeProgressKind(doc);

  if (container) {
    evidence.push(container.evidence);
  }
  if (heading) {
    evidence.push(heading.evidence);
  }
  if (progress) {
    evidence.push(progress.evidence);
  }
  if (editableForm) {
    evidence.push('visible editable controls');
  }
  if (hasNext) {
    evidence.push('visible Next control');
  }
  if (hasSubmit) {
    evidence.push('visible Submit control');
  }

  let kind: ActiveStageKind = 'unknown';
  if (container && earlierEditableStage(container.kind)) {
    kind = container.kind;
  } else if (heading && earlierEditableStage(heading.kind)) {
    kind = heading.kind;
  } else if (container?.kind === 'resume_upload' || heading?.kind === 'resume_upload') {
    kind = 'resume_upload';
  } else if (
    (container?.kind === 'review' || heading?.kind === 'review' || progress?.kind === 'review') &&
    hasSubmit &&
    !(editableForm && hasNext)
  ) {
    kind = 'review';
    evidence.push('positive Review evidence');
  } else if (progress && progress.kind !== 'review') {
    kind = progress.kind;
  } else if (heading && heading.kind !== 'review') {
    kind = heading.kind;
  } else if (container && container.kind !== 'review') {
    kind = container.kind;
  } else if (editableForm && hasNext) {
    kind = heading?.kind && heading.kind !== 'review' ? heading.kind : 'unknown';
    evidence.push('editable form with Next is not Review');
  }

  if (kind === 'review' && editableForm && hasNext) {
    kind = heading?.kind && heading.kind !== 'review' ? heading.kind : container?.kind && container.kind !== 'review' ? container.kind : 'unknown';
    evidence.push('visible editable form with Next overrides Review');
  }

  const reviewActive = kind === 'review' && hasSubmit && !(editableForm && hasNext);
  return {
    kind,
    label: kind === 'unknown' ? heading?.label || progress?.label || '' : STAGE_LABELS[kind],
    evidence,
    editableForm,
    hasNext,
    hasSubmit,
    reviewActive,
  };
}

export function isFinalReviewPage(doc: Document): boolean {
  return detectActiveStage(doc).reviewActive;
}
