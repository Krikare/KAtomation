import type { AnswerDecision, ScannedField } from '../shared/automationTypes';

function dispatch(el: Element): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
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
    options.find((opt) => {
      const text = opt.text.trim().toLowerCase();
      if (normalized === 'yes' || normalized === 'true') {
        return text === 'yes' || text.startsWith('yes');
      }
      if (normalized === 'no' || normalized === 'false') {
        return text === 'no' || text.startsWith('no');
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

async function fillCustomDropdown(doc: Document, el: Element, value: string): Promise<boolean> {
  (el as HTMLElement).click();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const options = Array.from(doc.querySelectorAll('[role="option"], [role="listbox"] li, .select-option'));
  const match = options.find((opt) => (opt.textContent || '').trim().toLowerCase() === value.toLowerCase());
  if (!match) {
    return false;
  }
  (match as HTMLElement).click();
  return true;
}

function meaningful(value: string): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && !/^(select|select\.\.\.|choose|choose\.\.\.|--|-|n\/a)$/i.test(trimmed);
}

export async function fillField(doc: Document, field: ScannedField, decision: AnswerDecision): Promise<boolean> {
  if (meaningful(field.current_value) && field.validation_status !== 'invalid') {
    return true;
  }
  if (!decision.predicted_answer || decision.requires_user_input || decision.abstained) {
    return false;
  }
  const el = findElement(doc, field);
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
  if (field.field_type === 'dropdown') {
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
    setNativeValue(el, value);
    return el.value === value;
  }
  return false;
}

export function collectValidationErrors(doc: Document): string[] {
  const nodes = Array.from(
    doc.querySelectorAll('[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error'),
  );
  return nodes.map((node) => (node.textContent || '').trim()).filter(Boolean);
}
