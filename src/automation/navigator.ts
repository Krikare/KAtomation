const NEXT_PATTERNS = [/^(next|continue|save and continue|save & continue|proceed|review|next step)$/i];
const SUBMIT_PATTERNS = [
  /submit application/i,
  /final submit/i,
  /^submit$/i,
  /complete application/i,
  /^apply$/i,
  /send application/i,
];
const BLOCKED_PATTERNS = [
  /create account/i,
  /sign up/i,
  /register/i,
  /pay/i,
  /payment/i,
  /^skip$/i,
  /apply manually/i,
  /autofill with resume/i,
  /upload resume/i,
  /upload cv/i,
];

function buttonText(el: Element): string {
  return ((el as HTMLElement).innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('value') || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isInteractable(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
    return false;
  }
  let current: HTMLElement | null = el;
  while (current) {
    if (current.hidden || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = current.style;
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const computed = window.getComputedStyle(current);
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        return false;
      }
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

function candidates(doc: Document): HTMLElement[] {
  return searchableDocuments(doc).flatMap((current) =>
    Array.from(
      current.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], [role="button"]'),
    ).filter((el) => isInteractable(el as HTMLElement)),
  ) as HTMLElement[];
}

export function findNextControl(doc: Document): HTMLElement | null {
  for (const el of candidates(doc)) {
    const text = buttonText(el);
    if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
      continue;
    }
    if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
      return el;
    }
  }
  return null;
}

export function findSubmitControl(doc: Document): HTMLElement | null {
  for (const el of candidates(doc)) {
    const text = buttonText(el);
    if (!text || BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) {
      continue;
    }
    if (NEXT_PATTERNS.some((pattern) => pattern.test(text))) {
      continue;
    }
    if (SUBMIT_PATTERNS.some((pattern) => pattern.test(text))) {
      return el;
    }
  }
  return null;
}

export function clickControl(el: HTMLElement): void {
  el.click();
}

export function detectConfirmation(doc: Document): { confirmed: boolean; evidence: string } {
  const confirm = doc.querySelector('#confirm, [data-confirmation], .confirmation, .application-confirmation');
  if (confirm instanceof HTMLElement) {
    const hidden =
      confirm.hidden ||
      confirm.getAttribute('aria-hidden') === 'true' ||
      (typeof window !== 'undefined' && window.getComputedStyle(confirm).display === 'none');
    if (hidden) {
      // Ignore confirmation copy that is present in the DOM but not yet shown.
    } else if ((confirm.innerText || '').trim()) {
      const visibleText = (confirm.innerText || '').replace(/\s+/g, ' ');
      const ref = visibleText.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
      return { confirmed: true, evidence: ref ? `${visibleText.slice(0, 80)} ${ref[1]}` : visibleText.slice(0, 120) };
    }
  }
  const text = (doc.body?.innerText || '').replace(/\s+/g, ' ');
  const patterns = [
    /application (has been )?submitted/i,
    /thank you for applying/i,
    /we have received your application/i,
    /application received/i,
    /successfully submitted/i,
    /your application is complete/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const ref = text.match(/(?:reference|confirmation|application)\s*(?:number|id|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
      return { confirmed: true, evidence: ref ? `${match[0]} ${ref[1]}` : match[0] };
    }
  }
  return { confirmed: false, evidence: '' };
}
