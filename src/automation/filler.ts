import type { AnswerDecision, ScannedField } from '../shared/automationTypes';
import { questionTextFor } from '../scanner/formScanner';
import { detectControlKind, interactWithControl, readControlValue, sourceMatches } from './controlDispatcher';
import { isUserEditing, setAutomationBusy, wasManuallyEdited } from './userControl';

function searchableRoots(doc: Document): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [doc];
  for (const node of Array.from(doc.querySelectorAll('*'))) {
    if (node.shadowRoot) {
      roots.push(node.shadowRoot);
    }
  }
  for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      const child = frame.contentDocument;
      if (child) {
        roots.push(...searchableRoots(child));
      }
    } catch {
      // Cross-origin frames cannot be filled by the extension.
    }
  }
  return roots;
}

export function findFieldElement(doc: Document, field: ScannedField): Element | null {
  for (const current of searchableRoots(doc)) {
    if (field.selector) {
      try {
        const found = current.querySelector(field.selector);
        if (found) {
          return found;
        }
      } catch {
        // Fall back to ID, name, or label matching for non-standard selectors.
      }
    }
    const byId = current instanceof Document ? current.getElementById(field.field_id) : current.querySelector(`#${typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(field.field_id) : field.field_id.replace(/["\\]/g, '\\$&')}`);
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
    const inputs = Array.from(
      current.querySelectorAll(
        'input, textarea, select, button[aria-haspopup], [role="combobox"], [role="radio"], [contenteditable="true"]',
      ),
    );
    const labelled = inputs.find((el) => {
      const attrLabel = (el.getAttribute('aria-label') || el.getAttribute('name') || el.id || '').toLowerCase();
      if (attrLabel && field.question_text.toLowerCase().includes(attrLabel)) {
        return true;
      }
      const scannedQuestion = questionTextFor(el.ownerDocument || doc, el).toLowerCase();
      return Boolean(scannedQuestion) && scannedQuestion === field.question_text.toLowerCase();
    });
    if (labelled) {
      return labelled;
    }
  }
  return null;
}

function meaningful(value: string): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && !/^(select|select\.\.\.|choose|choose\.\.\.|search|type to search|--|-|n\/a)$/i.test(trimmed);
}

function dropdownSelectionVerified(el: Element, expected = ''): boolean {
  const kind = detectControlKind(el);
  if (kind !== 'custom-dropdown' && kind !== 'searchable-dropdown' && kind !== 'hierarchical-dropdown' && kind !== 'select') {
    return meaningful(readControlValue(el));
  }
  const current = readControlValue(el);
  if (!meaningful(current)) {
    return false;
  }
  if (el instanceof HTMLInputElement && kind === 'searchable-dropdown') {
    const selected = el.dataset.selected || el.getAttribute('aria-activedescendant') || '';
    if (!selected) {
      return false;
    }
    return !expected || sourceMatches(selected, expected) || sourceMatches(current, expected);
  }
  if (expected) {
    return sourceMatches(current, expected);
  }
  return true;
}

export function fieldIsSatisfied(doc: Document, field: ScannedField, expected = ''): boolean {
  const el = findFieldElement(doc, field);
  if (!el) {
    return meaningful(field.current_value);
  }
  const kind = detectControlKind(el);
  if (kind === 'file') {
    return true;
  }
  if (kind === 'radio') {
    const current = readControlValue(el);
    return Boolean(current) && (!expected || sourceMatches(current, expected));
  }
  if (kind === 'checkbox') {
    return true;
  }
  if (kind === 'select' || kind === 'multiselect' || kind === 'custom-dropdown' || kind === 'searchable-dropdown' || kind === 'hierarchical-dropdown') {
    return dropdownSelectionVerified(el, expected);
  }
  return meaningful(readControlValue(el) || field.current_value);
}

export async function fillField(doc: Document, field: ScannedField, decision: AnswerDecision): Promise<boolean> {
  const el = findFieldElement(doc, field);
  if (el && (isUserEditing(el) || wasManuallyEdited(field.field_id, el))) {
    return meaningful(field.current_value) || fieldIsSatisfied(doc, field);
  }
  if (decision.validation_status === 'clear_optional') {
    if (!el || !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      return true;
    }
    if (meaningful(el.value) && field.validation_status !== 'invalid' && !wasManuallyEdited(field.field_id, el)) {
      setAutomationBusy(true);
      try {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) {
          setter.call(el, '');
        } else {
          el.value = '';
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } finally {
        setAutomationBusy(false);
      }
    }
    return !(el.value || '').trim();
  }
  if (el && fieldIsSatisfied(doc, field) && field.validation_status !== 'invalid') {
    const kind = detectControlKind(el);
    if (kind === 'searchable-dropdown' && el instanceof HTMLInputElement && !el.dataset.selected) {
      // A typed search string is not a completed dropdown selection.
    } else if (meaningful(field.current_value) || fieldIsSatisfied(doc, field)) {
      return true;
    }
  }
  if (decision.predicted_answer === null || decision.predicted_answer === undefined || decision.requires_user_input || decision.abstained) {
    return false;
  }
  if (!el) {
    return false;
  }
  const value = decision.predicted_answer;
  if (field.field_type === 'file' || detectControlKind(el) === 'file') {
    return true;
  }
  setAutomationBusy(true);
  try {
    const filled = await interactWithControl(doc, el, value);
    if (!filled) {
      return false;
    }
    return fieldIsSatisfied(doc, field, value) || filled;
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
  const nodes = searchableRoots(doc).flatMap((root) =>
    Array.from(
      root.querySelectorAll(
        '[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error, [data-automation-id="errorMessage"], [data-automation-id*="error"]',
      ),
    ),
  ).filter(errorVisible);
  const messages = nodes
    .map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((text) => text && !/^(first name|last name|email|phone)(\s*\*)?$/i.test(text));
  const bodyText = (doc.body?.innerText || '').replace(/\s+/g, ' ');
  for (const pattern of [/how did you hear about us\??\s+is required/i, /enter a valid format for phone number/i]) {
    const match = bodyText.match(pattern);
    if (match) {
      messages.push(match[0]);
    }
  }
  return [...new Set(messages)];
}
