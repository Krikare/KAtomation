import type { AnswerDecision, ScannedField } from '../shared/automationTypes';
import { questionTextFor } from '../scanner/formScanner';
import { detectControlKind, interactWithControl, readControlValue, sourceMatches } from './controlDispatcher';
import { fileFieldSatisfied, hasMeaningfulValue } from './formDetector';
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
    const byAutomation = current.querySelector(`[data-automation-id="${escaped}"], [data-fkit-id="${escaped}"]`);
    if (byAutomation) {
      return byAutomation;
    }
    const inputs = Array.from(
      current.querySelectorAll(
        'input, textarea, select, button[aria-haspopup], button[data-automation-id], [role="combobox"], [role="radio"], [contenteditable="true"], [data-uxi-widget-type="selectinput"]',
      ),
    );
    const labelled = inputs.filter((el) => {
      const attrLabel = (el.getAttribute('aria-label') || el.getAttribute('name') || el.id || '').toLowerCase();
      if (attrLabel && field.question_text.toLowerCase().includes(attrLabel)) {
        return true;
      }
      const scannedQuestion = questionTextFor(el.ownerDocument || doc, el).toLowerCase();
      return Boolean(scannedQuestion) && scannedQuestion === field.question_text.toLowerCase();
    });
    if (labelled.length === 1 || (field.field_type === 'radio' && labelled.length > 1)) {
      return labelled[0] || null;
    }
  }
  return null;
}

function meaningful(value: string): boolean {
  return hasMeaningfulValue(value);
}

function validEmail(value: string): boolean {
  return /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test((value || '').trim());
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
    return fileFieldSatisfied(doc, field.question_text, field.required);
  }
  if (kind === 'radio') {
    const current = readControlValue(el);
    return Boolean(current) && (!expected || sourceMatches(current, expected));
  }
  if (kind === 'checkbox') {
    const current = readControlValue(el) || field.current_value;
    if (!field.required && !expected) {
      return true;
    }
    if (expected && /^(no|false|0)$/i.test(expected)) {
      return !/^(yes|true|checked|on|1)$/i.test(current);
    }
    return /^(yes|true|checked|on|1)$/i.test(current) || (el instanceof HTMLInputElement && el.checked);
  }
  if (kind === 'select' || kind === 'multiselect' || kind === 'custom-dropdown' || kind === 'searchable-dropdown' || kind === 'hierarchical-dropdown') {
    return dropdownSelectionVerified(el, expected);
  }
  if (kind === 'date') {
    const current = readControlValue(el) || field.current_value;
    if (!meaningful(current)) {
      return false;
    }
    if (!expected) {
      return true;
    }
    const currentYear = current.match(/(\d{4})/)?.[1] || '';
    const expectedYear = expected.match(/(\d{4})/)?.[1] || '';
    const currentMonth = current.match(/(?:^|\D)(\d{1,2})(?:\D|$)/)?.[1] || '';
    const expectedMonth = expected.match(/^(\d{1,2})\//)?.[1] || expected.match(/-(\d{2})/)?.[1] || '';
    return Boolean(currentYear && expectedYear && currentYear === expectedYear && (!expectedMonth || currentMonth.padStart(2, '0') === expectedMonth.padStart(2, '0')));
  }
  const current = readControlValue(el) || field.current_value;
  if (/e-?mail/i.test(field.question_text) || field.field_type === 'email') {
    return validEmail(current) && (!expected || current.trim().toLowerCase() === expected.trim().toLowerCase());
  }
  return meaningful(current);
}

export async function fillField(doc: Document, field: ScannedField, decision: AnswerDecision): Promise<boolean> {
  const el = findFieldElement(doc, field);
  const currentValue = el ? readControlValue(el) || field.current_value : field.current_value;
  const unanswered = !meaningful(currentValue) && !fieldIsSatisfied(doc, field);
  if (el && wasManuallyEdited(field.field_id, el) && !unanswered) {
    return meaningful(field.current_value) || fieldIsSatisfied(doc, field);
  }
  if (el && isUserEditing(el) && !unanswered) {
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
    const current = readControlValue(el) || field.current_value;
    const wantsReplacement = Boolean(
      decision.predicted_answer &&
        decision.source !== 'existing_value' &&
        current.trim() !== decision.predicted_answer.trim(),
    );
    if (kind === 'searchable-dropdown' && el instanceof HTMLInputElement && !el.dataset.selected) {
      // A typed search string is not a completed dropdown selection.
    } else if (!wantsReplacement && (meaningful(field.current_value) || fieldIsSatisfied(doc, field))) {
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
    return fileFieldSatisfied(doc, field.question_text, field.required);
  }
  setAutomationBusy(true);
  try {
    const filled = await interactWithControl(doc, el, value);
    if (!filled) {
      return false;
    }
    if (/e-?mail/i.test(field.question_text) || field.field_type === 'email') {
      const accepted = readControlValue(el);
      return validEmail(accepted) && accepted.trim().toLowerCase() === value.trim().toLowerCase();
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
        '[aria-invalid="true"], .error, .field-error, [role="alert"], .validation-error, [data-automation-id="errorMessage"], [data-automation-id="errorHeading"], [data-automation-id="errorBanner"], [data-automation-id="inputAlert"], [data-automation-id*="error"]',
      ),
    ),
  ).filter(errorVisible);
  const messages = nodes
    .map((node) => (node.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((text) => text && !/^(first name|last name|family name|email|phone)(\s*\*)?$/i.test(text));
  const bodyText = ((doc.body?.innerText || doc.body?.textContent || '') as string).replace(/\s+/g, ' ');
  const patterns = [
    /how did you hear about us\??[^.]{0,80}(required|must have a value|missing)/i,
    /previously been employed[^.]{0,120}(required|must have a value|missing)/i,
    /phone device type[^.]{0,80}(required|must have a value|missing)/i,
    /email[^.]{0,80}(invalid|valid email|email address format)/i,
    /invalid email address format/i,
    /enter a valid format for phone number/i,
    /errors found/i,
  ];
  for (const pattern of patterns) {
    const match = bodyText.match(pattern);
    if (match) {
      messages.push(match[0]);
    }
  }
  return [...new Set(messages)];
}

export function errorMentionsField(errors: string[], field: ScannedField): boolean {
  const question = field.question_text.toLowerCase();
  const tokens = [
    question,
    question.replace(/\?.*$/, '').trim(),
    /e-?mail/i.test(question) ? 'email' : '',
    /device type/i.test(question) ? 'phone device type' : '',
    /how did you hear/i.test(question) ? 'how did you hear' : '',
    /previously been employed|previously worked|former employee/i.test(question) ? 'previously' : '',
    /family name|last name/i.test(question) ? 'family name' : '',
  ].filter(Boolean);
  return errors.some((error) => {
    const text = error.toLowerCase();
    return tokens.some((token) => token && text.includes(token));
  });
}

export function blockingValidationErrors(doc: Document): string[] {
  return collectValidationErrors(doc).filter((text) => !/capitali[sz]ation/i.test(text));
}
