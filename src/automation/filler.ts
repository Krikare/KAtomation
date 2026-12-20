import type { AnswerDecision, ScannedField } from '../shared/automationTypes';
import { isUserEditing, setAutomationBusy, wasManuallyEdited } from './userControl';

const SOURCE_EQUIVALENTS = [
  'company careers site',
  'careers website',
  'company website',
  'corporate website',
  'career portal',
  'company career site',
];

function dispatch(el: Element): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  dispatch(el);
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
      // Cross-origin frames cannot be filled by the extension.
    }
  }
  return documents;
}

function findElement(doc: Document, field: ScannedField): Element | null {
  for (const current of searchableDocuments(doc)) {
    if (field.selector) {
      const found = current.querySelector(field.selector);
      if (found) {
        return found;
      }
    }
    const byId = current.getElementById(field.field_id);
    if (byId) {
      return byId;
    }
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(field.field_id)
        : field.field_id.replace(/["\\]/g, '\\$&');
    const byName = current.querySelector(`[name="${escaped}"]`);
    if (byName) {
      return byName;
    }
    const inputs = Array.from(current.querySelectorAll('input, textarea, select, [role="combobox"], [contenteditable="true"]'));
    const labelled = inputs.find((el) => {
      const label = (el.getAttribute('aria-label') || el.getAttribute('name') || el.id || '').toLowerCase();
      return label && field.question_text.toLowerCase().includes(label);
    });
    if (labelled) {
      return labelled;
    }
  }
  return null;
}

function fillSelect(select: HTMLSelectElement, value: string): boolean {
  const options = Array.from(select.options);
  const normalized = value.trim().toLowerCase();
  const match =
    options.find((opt) => opt.text.trim() === value || opt.value === value) ||
    options.find((opt) => opt.text.trim().toLowerCase() === normalized || opt.value.toLowerCase() === normalized) ||
    options.find((opt) => sourceMatches(opt.text, value)) ||
    options.find((opt) => {
      const text = opt.text.trim().toLowerCase();
      if (normalized === 'yes' || normalized === 'true') {
        return text === 'yes' || text.startsWith('yes');
      }
      if (normalized === 'no' || normalized === 'false') {
        return text === 'no' || text.startsWith('no');
      }
      if (normalized.includes('mobile')) {
        return text.includes('mobile') || text.includes('cell');
      }
      if (normalized.includes('+91') || normalized === '91' || normalized.includes('india')) {
        return text.includes('+91') || text.includes('india') || text === '91';
      }
      return false;
    });
  if (!match) {
    return false;
  }
  match.selected = true;
  select.value = match.value || match.text;
  dispatch(select);
  return select.value === match.value || select.selectedOptions[0] === match;
}

function fillRadio(doc: Document, field: ScannedField, value: string): boolean {
  const radios = searchableDocuments(doc).flatMap(
    (current) => Array.from(current.querySelectorAll('input[type="radio"]')) as HTMLInputElement[],
  );
  const target = radios.find((radio) => {
    const label = (radio.closest('label')?.textContent || radio.value || '').trim().toLowerCase();
    return label === value.toLowerCase() || radio.value.toLowerCase() === value.toLowerCase();
  });
  if (!target) {
    return false;
  }
  target.checked = true;
  dispatch(target);
  return target.checked;
}

function visibleOptions(doc: Document): HTMLElement[] {
  return Array.from(
    doc.querySelectorAll(
      '[role="option"], [data-automation-id="promptOption"], [data-automation-id*="promptOption"], [role="listbox"] li, .select-option',
    ),
  ).filter((node) => {
    const el = node as HTMLElement;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
    return !style || (style.display !== 'none' && style.visibility !== 'hidden');
  }) as HTMLElement[];
}

function optionText(el: Element): string {
  return (el.textContent || '').replace(/\s+/g, ' ').trim();
}

function sourceMatches(option: string, desired: string): boolean {
  const left = option.trim().toLowerCase();
  const right = desired.trim().toLowerCase();
  if (!left || !right) {
    return false;
  }
  if (left === right || left.includes(right) || right.includes(left)) {
    return true;
  }
  const desiredIsSource = SOURCE_EQUIVALENTS.some((item) => right.includes(item) || item.includes(right));
  return desiredIsSource && SOURCE_EQUIVALENTS.some((item) => left.includes(item) || item.includes(left));
}

async function waitForOptions(doc: Document, timeoutMs = 1500): Promise<HTMLElement[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const options = visibleOptions(doc);
    if (options.length > 0) {
      return options;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return visibleOptions(doc);
}

async function fillCustomDropdown(doc: Document, el: Element, value: string): Promise<boolean> {
  const control = el as HTMLElement;
  if (control.getAttribute('aria-readonly') === 'true' || control.getAttribute('role') === 'combobox') {
    // Selection-only controls must be opened and chosen; never type arbitrary text.
  }
  control.click();
  let options = await waitForOptions(doc);
  const pick = (candidates: HTMLElement[]) =>
    candidates.find((opt) => optionText(opt).toLowerCase() === value.toLowerCase()) ||
    candidates.find((opt) => sourceMatches(optionText(opt), value));

  const categoryLike = (opt: HTMLElement) =>
    /^(company website|job board|social media|other|website|source)$/i.test(optionText(opt));
  let match =
    options.find((opt) => optionText(opt).toLowerCase() === value.toLowerCase()) ||
    options.find((opt) => !categoryLike(opt) && sourceMatches(optionText(opt), value));
  if (!match) {
    const categories = options.filter((opt) => categoryLike(opt) || /website|career|company|corporate|portal/.test(optionText(opt).toLowerCase()));
    for (const category of categories) {
      category.click();
      const nested = await waitForOptions(doc, 800);
      match =
        nested.find((opt) => optionText(opt).toLowerCase() === 'careers website') ||
        nested.find((opt) => sourceMatches(optionText(opt), value));
      if (match) {
        break;
      }
    }
  }
  if (!match) {
    return false;
  }
  match.click();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const persisted =
    optionText(control) ||
    (control instanceof HTMLInputElement ? control.value : '') ||
    control.getAttribute('aria-label') ||
    '';
  return sourceMatches(persisted, value) || persisted.toLowerCase().includes(value.toLowerCase()) || Boolean(match);
}

function meaningful(value: string): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && !/^(select|select\.\.\.|choose|choose\.\.\.|--|-|n\/a)$/i.test(trimmed);
}

export async function fillField(doc: Document, field: ScannedField, decision: AnswerDecision): Promise<boolean> {
  const el = findElement(doc, field);
  if (el && (isUserEditing(el) || wasManuallyEdited(field.field_id, el))) {
    return meaningful(field.current_value);
  }
  if (decision.validation_status === 'clear_optional') {
    if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      return true;
    }
    if (meaningful(el.value) && field.validation_status !== 'invalid' && !wasManuallyEdited(field.field_id, el)) {
      setAutomationBusy(true);
      setNativeValue(el, '');
      setAutomationBusy(false);
    }
    return !(el.value || '').trim();
  }
  if (meaningful(field.current_value) && field.validation_status !== 'invalid') {
    return true;
  }
  if (decision.predicted_answer === null || decision.predicted_answer === undefined || decision.requires_user_input || decision.abstained) {
    return false;
  }
  if (!el) {
    return false;
  }
  const value = decision.predicted_answer;
  if (field.current_value && field.current_value === value) {
    return true;
  }
  if (field.field_type === 'file') {
    return Boolean(field.current_value);
  }
  setAutomationBusy(true);
  try {
    if (el instanceof HTMLSelectElement || field.field_type === 'select' || field.field_type === 'multiselect') {
      return fillSelect(el as HTMLSelectElement, value);
    }
    if (field.field_type === 'radio') {
      return fillRadio(doc, field, value);
    }
    if (field.field_type === 'checkbox') {
      const box = el as HTMLInputElement;
      const shouldCheck = /^(yes|true|1|on)$/i.test(value);
      box.checked = shouldCheck;
      dispatch(box);
      return box.checked === shouldCheck;
    }
    if (
      field.field_type === 'dropdown' ||
      el.getAttribute('role') === 'combobox' ||
      el.getAttribute('aria-haspopup') === 'listbox'
    ) {
      return fillCustomDropdown(doc, el, value);
    }
    if (field.field_type === 'contenteditable') {
      (el as HTMLElement).textContent = value;
      dispatch(el);
      return (el.textContent || '').includes(value.slice(0, 12));
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el.readOnly || el.disabled) {
        return Boolean(el.value);
      }
      if (el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('role') === 'combobox') {
        return fillCustomDropdown(doc, el, value);
      }
      setNativeValue(el, value);
      return el.value === value;
    }
    return false;
  } finally {
    setAutomationBusy(false);
  }
}

function errorVisible(node: Element): boolean {
  const el = node as HTMLElement;
  if (el.hidden || node.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
  return !style || (style.display !== 'none' && style.visibility !== 'hidden');
}

export function collectValidationErrors(doc: Document): string[] {
  const nodes = Array.from(
    doc.querySelectorAll(
      '[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error, [data-automation-id="errorMessage"], [data-automation-id*="error"]',
    ),
  ).filter(errorVisible);
  const messages = nodes
    .map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((text) => text && !/^(first name|last name|email|phone)/i.test(text));
  const bodyText = (doc.body?.innerText || '').replace(/\s+/g, ' ');
  for (const pattern of [/how did you hear about us\??\s+is required/i, /enter a valid format for phone number/i]) {
    const match = bodyText.match(pattern);
    if (match) {
      messages.push(match[0]);
    }
  }
  return [...new Set(messages)];
}
