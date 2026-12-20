import type { FieldType, ScannedField } from '../shared/automationTypes';

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'password']);

function visible(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    const html = current as HTMLElement;
    if (html.hidden || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = html.style;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) {
      return false;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const computed = window.getComputedStyle(html);
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        return false;
      }
    }
    current = current.parentElement;
  }
  return true;
}

function textOf(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function labelledBy(doc: Document, el: Element): string {
  const labelled = el.getAttribute('aria-labelledby');
  if (!labelled) {
    return '';
  }
  return labelled
    .split(/\s+/)
    .map((id) => textOf(doc.getElementById(id)))
    .filter(Boolean)
    .join(' ');
}

export function questionTextFor(doc: Document, el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) {
    return aria.trim();
  }
  const by = labelledBy(doc, el);
  if (by) {
    return by;
  }
  const id = el.getAttribute('id');
  if (id) {
    const label = doc.querySelector(`label[for="${cssEscape(id)}"]`);
    if (textOf(label)) {
      return textOf(label);
    }
  }
  const wrapping = el.closest('label');
  if (wrapping && textOf(wrapping)) {
    return textOf(wrapping);
  }
  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) {
    return placeholder.trim();
  }
  const name = el.getAttribute('name') || el.getAttribute('id') || '';
  const nearby = el.closest('div,fieldset,li,section,p');
  if (nearby) {
    const legend = nearby.querySelector('legend, label, .label, [data-label]');
    if (textOf(legend)) {
      return textOf(legend);
    }
  }
  return name.replace(/[_-]+/g, ' ').trim();
}

export function sectionContextFor(el: Element): string {
  const section = el.closest('section, fieldset, [data-section], form, article');
  if (!section) {
    return '';
  }
  const heading = section.querySelector('h1,h2,h3,h4,legend,[data-section-title]');
  return textOf(heading).slice(0, 120);
}

function fieldTypeOf(el: Element): FieldType {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') {
    return 'textarea';
  }
  if (tag === 'select') {
    return (el as HTMLSelectElement).multiple ? 'multiselect' : 'select';
  }
  if ((el as HTMLElement).isContentEditable) {
    return 'contenteditable';
  }
  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role === 'combobox' || role === 'listbox') {
    return 'dropdown';
  }
  if (role === 'radio') {
    return 'radio';
  }
  if (role === 'checkbox') {
    return 'checkbox';
  }
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  if (type === 'email') return 'email';
  if (type === 'tel') return 'tel';
  if (type === 'number') return 'number';
  if (type === 'date') return 'date';
  if (type === 'month') return 'month';
  if (type === 'file') return 'file';
  if (type === 'radio') return 'radio';
  if (type === 'checkbox') return 'checkbox';
  if (tag === 'input' || tag === 'textarea') return 'text';
  return 'unknown';
}

function optionsFor(doc: Document, el: Element, type: FieldType): string[] {
  if (type === 'select' || type === 'multiselect') {
    return Array.from((el as HTMLSelectElement).options)
      .map((opt) => opt.text.trim())
      .filter((text) => text && !/^select/i.test(text));
  }
  if (type === 'radio') {
    const name = el.getAttribute('name');
    if (!name) {
      return [];
    }
    return Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape(name)}"]`)).map(
      (radio) => questionTextFor(doc, radio) || (radio as HTMLInputElement).value,
    );
  }
  const listId = el.getAttribute('aria-controls') || el.getAttribute('list');
  if (listId) {
    const list = doc.getElementById(listId);
    if (list) {
      return Array.from(list.querySelectorAll('[role="option"], option, li'))
        .map((opt) => textOf(opt))
        .filter(Boolean);
    }
  }
  return [];
}

function currentValue(el: Element, type: FieldType): string {
  if (type === 'checkbox' || type === 'radio') {
    return (el as HTMLInputElement).checked ? (el as HTMLInputElement).value || 'yes' : '';
  }
  if (type === 'select' || type === 'multiselect') {
    return (el as HTMLSelectElement).value;
  }
  if (type === 'contenteditable') {
    return textOf(el);
  }
  return ((el as HTMLInputElement).value || '').trim();
}

function requiredOf(el: Element): boolean {
  return (
    el.hasAttribute('required') ||
    el.getAttribute('aria-required') === 'true' ||
    /\*/.test(questionTextFor(el.ownerDocument, el))
  );
}

function collectDocuments(doc: Document): Document[] {
  const documents = [doc];
  for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      const child = frame.contentDocument;
      if (child && visible(frame)) {
        documents.push(...collectDocuments(child));
      }
    } catch {
      // Cross-origin frames are inaccessible and are skipped.
    }
  }
  return documents;
}

function collectRoots(doc: Document): Array<Document | ShadowRoot> {
  const roots: Array<Document | ShadowRoot> = [];
  for (const current of collectDocuments(doc)) {
    roots.push(current);
    for (const node of Array.from(current.querySelectorAll('*'))) {
      if (node.shadowRoot) {
        roots.push(node.shadowRoot);
      }
    }
  }
  return roots;
}

function queryAll(root: Document | ShadowRoot, selector: string): Element[] {
  return Array.from(root.querySelectorAll(selector));
}

export function scanDocument(doc: Document): ScannedField[] {
  const fields: ScannedField[] = [];
  const seen = new Set<Element>();
  const roots = collectRoots(doc);

  for (const root of roots) {
    const candidates = [
      ...queryAll(root, 'input, textarea, select'),
      ...queryAll(root, '[role="combobox"], [role="listbox"], [contenteditable="true"]'),
    ];
    for (const el of candidates) {
      if (seen.has(el)) {
        continue;
      }
      seen.add(el);
      const type = fieldTypeOf(el);
      if (el.tagName.toLowerCase() === 'input' && SKIP_INPUT_TYPES.has(((el as HTMLInputElement).type || '').toLowerCase())) {
        continue;
      }
      const owner = el.ownerDocument || doc;
      if (type === 'radio') {
        const name = el.getAttribute('name') || questionTextFor(owner, el);
        if (fields.some((field) => field.field_type === 'radio' && field.question_text === (el.closest('fieldset,div')?.querySelector('legend,label')?.textContent || name))) {
          // Keep first radio in a group as the representative field.
        }
      }
      const question = questionTextFor(owner, el);
      const id =
        el.getAttribute('id') ||
        el.getAttribute('name') ||
        el.getAttribute('data-automation-id') ||
        `field_${fields.length + 1}`;
      fields.push({
        field_id: id,
        question_text: question || id,
        field_type: type,
        available_options: optionsFor(owner, el, type),
        required: requiredOf(el),
        current_value: currentValue(el, type),
        section_context: sectionContextFor(el),
        visibility: visible(el),
        enabled: !(el as HTMLInputElement).disabled && el.getAttribute('aria-disabled') !== 'true',
        validation_status:
          el.getAttribute('aria-invalid') === 'true' || Boolean(el.closest('[data-automation-id*="error"], .error, .field-error'))
            ? 'invalid'
            : 'unknown',
        selector: el.getAttribute('id') ? `#${el.getAttribute('id')}` : '',
      });
    }
  }

  // Deduplicate radio groups by name.
  const radioNames = new Set<string>();
  return fields.filter((field) => {
    if (field.field_type !== 'radio') {
      return field.visibility && field.enabled;
    }
    const key = field.question_text + field.section_context;
    if (radioNames.has(key)) {
      return false;
    }
    radioNames.add(key);
    return field.visibility && field.enabled;
  });
}

export function extractJobText(doc: Document): { company: string; title: string; text: string } {
  const title =
    textOf(doc.querySelector('h1')) ||
    textOf(doc.querySelector('[data-job-title]')) ||
    doc.title;
  const company =
    textOf(doc.querySelector('[data-company]')) ||
    textOf(doc.querySelector('.company')) ||
    '';
  const description =
    textOf(doc.querySelector('[data-job-description], #job-description, .job-description, article')) ||
    textOf(doc.body).slice(0, 8000);
  return { company, title, text: description };
}

export function detectCaptchaOrMfa(doc: Document): string | null {
  const text = textOf(doc.body).toLowerCase();
  if (doc.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, #captcha')) {
    return 'CAPTCHA challenge detected.';
  }
  if (/\bcaptcha\b/.test(text) && doc.querySelector('input[name*="captcha" i]')) {
    return 'CAPTCHA challenge detected.';
  }
  if (/\b(mfa|multi-factor|one-time password|verification code)\b/.test(text) && doc.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i]')) {
    return 'MFA challenge detected.';
  }
  return null;
}

export function detectLoginWall(doc: Document): boolean {
  const password = doc.querySelector('input[type="password"]');
  const loginText = /sign in|log in|login/i.test(textOf(doc.body).slice(0, 1500));
  return Boolean(password && loginText);
}
