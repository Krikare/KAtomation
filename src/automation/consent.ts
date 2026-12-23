import { backendJson } from '../shared/backend';
import { questionTextFor } from '../scanner/formScanner';

export interface ConsentTarget {
  element: HTMLInputElement | HTMLElement;
  question: string;
  consentType: 'privacy' | 'terms' | 'other';
  employer: string;
  policyVersion: string;
  checked: boolean;
}

const sessionAuthorized = new Set<string>();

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

function consentKey(employer: string, consentType: string, policyVersion: string): string {
  return `${employer}|${consentType}|${policyVersion}`.toLowerCase();
}

function classifyConsent(question: string): ConsentTarget['consentType'] | null {
  if (/marketing|job alerts|promotional/i.test(question)) {
    return null;
  }
  if (/privacy/i.test(question)) {
    return 'privacy';
  }
  if (/terms and conditions|terms of use|i have read and consent/i.test(question)) {
    return 'terms';
  }
  if (/consent|agree/i.test(question) && /read|terms|policy/i.test(question)) {
    return 'terms';
  }
  return null;
}

function employerFromQuestion(question: string): string {
  const named = question.match(
    /(?:the\s+)?([A-Z][A-Za-z0-9&.\-]+(?:\s+[A-Z][A-Za-z0-9&.\-]+)*)\s+(?:privacy policy|terms and conditions|terms of use)/,
  );
  return (named?.[1] || '').trim();
}

function employerFromDocument(doc: Document): string {
  return (doc.querySelector('[data-company]')?.textContent || '').replace(/\s+/g, ' ').trim();
}

function versionFromQuestion(question: string): string {
  return question.match(/\bversion\s*[:#]?\s*([A-Za-z0-9._-]+)/i)?.[1] || '';
}

function isChecked(el: Element): boolean {
  if (el instanceof HTMLInputElement) {
    return el.checked;
  }
  return el.getAttribute('aria-checked') === 'true';
}

export function requiredConsentTargets(doc: Document): ConsentTarget[] {
  const nodes = Array.from(doc.querySelectorAll('input[type="checkbox"], [role="checkbox"]')).filter(visible);
  const targets: ConsentTarget[] = [];
  for (const node of nodes) {
    const question = questionTextFor(doc, node) || textOf(node.closest('label')) || node.getAttribute('aria-label') || '';
    const consentType = classifyConsent(question);
    if (!consentType) {
      continue;
    }
    const required =
      (node instanceof HTMLInputElement && node.required) ||
      node.getAttribute('aria-required') === 'true' ||
      /\*/.test(question) ||
      /consent|agree|privacy|terms/i.test(question);
    if (!required) {
      continue;
    }
    targets.push({
      element: node as HTMLInputElement | HTMLElement,
      question,
      consentType,
      employer: employerFromQuestion(question) || employerFromDocument(doc),
      policyVersion: versionFromQuestion(question),
      checked: isChecked(node),
    });
  }
  return targets;
}

export function requiredConsentsSatisfied(doc: Document): boolean {
  const targets = requiredConsentTargets(doc);
  return targets.length > 0 && targets.every((target) => target.checked);
}

export function recordSessionConsent(targets: ConsentTarget[]): void {
  for (const target of targets) {
    if (!target.checked) {
      continue;
    }
    sessionAuthorized.add(consentKey(target.employer, target.consentType, target.policyVersion));
    sessionAuthorized.add(consentKey('', target.consentType, target.policyVersion));
    sessionAuthorized.add(consentKey(target.employer, target.consentType, ''));
    sessionAuthorized.add(consentKey('', target.consentType, ''));
  }
}

export function sessionConsentAuthorized(consentType: string, employer = '', policyVersion = ''): boolean {
  return (
    sessionAuthorized.has(consentKey(employer, consentType, policyVersion)) ||
    sessionAuthorized.has(consentKey('', consentType, policyVersion)) ||
    sessionAuthorized.has(consentKey(employer, consentType, '')) ||
    sessionAuthorized.has(consentKey('', consentType, ''))
  );
}

export async function persistAuthorizedConsents(targets: ConsentTarget[]): Promise<void> {
  for (const target of targets) {
    if (!target.checked || !target.employer || !target.policyVersion || target.consentType === 'other') {
      continue;
    }
    await backendJson('/v1/profile/consents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employer: target.employer,
        consent_type: target.consentType,
        policy_version: target.policyVersion,
        authorized: true,
        confirmed_read: true,
      }),
    }).catch(() => undefined);
  }
}

export function resetSessionConsents(): void {
  sessionAuthorized.clear();
}
