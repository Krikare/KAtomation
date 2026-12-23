import { scanDocument } from '../scanner/formScanner';
import { detectActiveStage } from './stageDetection';

export const FORM_READY_TIMEOUT_MS = 30000;
const POLL_MS = 200;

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

export function hasLoadingIndicator(doc: Document): boolean {
  const selectors = [
    '[data-automation-id="loadingSpinner"]',
    '[data-automation-id="wd-LoadingPanel"]',
    '[data-automation-id*="loading" i]',
    '[aria-busy="true"]',
    '[role="progressbar"]',
    '.loading-spinner',
    '.wd-loading',
    '#loading',
    '[data-loading="true"]',
  ];
  if (selectors.some((selector) => Array.from(doc.querySelectorAll(selector)).some(visible))) {
    return true;
  }
  const text = (doc.body?.innerText || '').replace(/\s+/g, ' ').trim();
  return /^(loading|please wait|loading\.\.\.)$/i.test(text) || /\bloading (application|form|page)\b/i.test(text);
}

export function isApplicationRoute(url: string): boolean {
  return /myworkdayjobs\.com|myworkday\.com/i.test(url) && /\/apply(?:\/|$)|#\/?.*apply/i.test(url);
}

export function answerableFieldCount(doc: Document): number {
  return scanDocument(doc).filter((field) => field.field_type !== 'file' && field.visibility).length;
}

export function isFormHydrated(doc: Document): boolean {
  if (hasLoadingIndicator(doc)) {
    return false;
  }
  const stage = detectActiveStage(doc);
  if (stage.reviewActive) {
    return true;
  }
  const fields = answerableFieldCount(doc);
  if (fields > 0 && (stage.editableForm || stage.kind !== 'unknown' || stage.hasNext)) {
    return true;
  }
  return false;
}

export function isFormSettled(doc: Document): boolean {
  if (hasLoadingIndicator(doc)) {
    return false;
  }
  if (isFormHydrated(doc)) {
    return true;
  }
  const stage = detectActiveStage(doc);
  return Boolean((stage.hasNext || stage.hasSubmit) && stage.kind !== 'unknown' && stage.kind !== 'resume_upload');
}

export function looksLikePendingApplication(doc: Document, url = ''): boolean {
  if (hasLoadingIndicator(doc)) {
    return true;
  }
  if (isApplicationRoute(url || doc.location?.href || '')) {
    return !isFormHydrated(doc);
  }
  const stage = detectActiveStage(doc);
  if (stage.kind !== 'unknown' && stage.kind !== 'resume_upload' && !isFormHydrated(doc)) {
    return true;
  }
  const progress = doc.querySelector('[data-automation-id="progressBar"], [aria-label*="progress" i], nav[aria-label*="progress" i]');
  return Boolean(progress && !isFormHydrated(doc));
}

export async function waitForFormReady(
  doc: Document,
  options: {
    timeoutMs?: number;
    url?: string;
    cancelled?: () => boolean;
  } = {},
): Promise<'ready' | 'timeout' | 'cancelled'> {
  const timeoutMs = options.timeoutMs ?? FORM_READY_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (options.cancelled?.()) {
      return 'cancelled';
    }
    if (isFormHydrated(doc)) {
      return 'ready';
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  if (options.cancelled?.()) {
    return 'cancelled';
  }
  return isFormHydrated(doc) ? 'ready' : 'timeout';
}
