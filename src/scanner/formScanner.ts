import type { FieldType, ScannedField } from '../shared/automationTypes';
import { detectControlKind, readControlValue } from '../automation/controlDispatcher';
import { wasManuallyEdited } from '../automation/userControl';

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

function findRadioGroupContainer(doc: Document, el: Element): Element | null {
  const explicit = el.closest('fieldset, [role="radiogroup"], [data-automation-id*="radio"]');
  if (explicit) {
    return explicit;
  }
  let current: Element | null = el.parentElement;
  while (current && current !== doc.body) {
    if (current.querySelectorAll('input[type="radio"], [role="radio"]').length >= 2) {
      return current;
    }
    current = current.parentElement;
  }
  return el.closest('section, div');
}

function radioGroupQuestion(doc: Document, el: Element): string {
  const group = findRadioGroupContainer(doc, el);
  if (group) {
    const labelled = group.getAttribute('aria-labelledby');
    if (labelled) {
      const text = labelled
        .split(/\s+/)
        .map((id) => textOf(doc.getElementById(id)))
        .filter(Boolean)
        .join(' ');
      if (text) {
        return text;
      }
    }
    const aria = group.getAttribute('aria-label');
    if (aria?.trim()) {
      return aria.trim();
    }
    const legend = group.querySelector('legend, [data-automation-id="formLabel"], .question, h2, h3, h4');
    if (textOf(legend) && !/^(yes|no)$/i.test(textOf(legend))) {
      return textOf(legend);
    }
    const labels = Array.from(group.querySelectorAll('label')).map((label) => textOf(label));
    const question = labels.find((text) => text && !/^(yes|no)$/i.test(text) && text.length > 3);
    if (question) {
      return question;
    }
  }
  const name = el.getAttribute('name') || '';
  return name.replace(/[_-]+/g, ' ').trim();
}

function precedingLabel(el: Element): string {
  let node: Element | null = el.previousElementSibling;
  while (node) {
    const tag = node.tagName.toLowerCase();
    if (tag === 'label' || node.getAttribute('data-automation-id') === 'formLabel') {
      const text = textOf(node);
      if (text) {
        return text;
      }
    }
    if (['input', 'textarea', 'select', 'button'].includes(tag)) {
      break;
    }
    node = node.previousElementSibling;
  }
  return '';
}

function uniqueSelector(el: Element): string {
  const doc = el.ownerDocument;
  const idAttr = el.getAttribute('id');
  if (idAttr) {
    const selector = `#${cssEscape(idAttr)}`;
    try {
      if (doc.querySelectorAll(selector).length === 1) {
        return selector;
      }
    } catch {
      // Fall through to a more specific selector.
    }
  }
  const automationId = el.getAttribute('data-automation-id');
  if (automationId) {
    const selector = `[data-automation-id="${cssEscape(automationId)}"]`;
    try {
      if (doc.querySelectorAll(selector).length === 1) {
        return selector;
      }
    } catch {
      // Fall through to a more specific selector.
    }
  }
  const name = el.getAttribute('name');
  if (name) {
    const selector = `${el.tagName.toLowerCase()}[name="${cssEscape(name)}"]`;
    try {
      if (doc.querySelectorAll(selector).length === 1) {
        return selector;
      }
    } catch {
      // Fall through to a more specific selector.
    }
  }
  if (el.classList.length > 0) {
    const selector = `${el.tagName.toLowerCase()}.${Array.from(el.classList)
      .map((value) => cssEscape(value))
      .join('.')}`;
    try {
      if (doc.querySelectorAll(selector).length === 1) {
        return selector;
      }
    } catch {
      // Fall through to a path selector.
    }
  }
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node !== doc.documentElement) {
    const parent: Element | null = node.parentElement;
    if (!parent) {
      break;
    }
    const tag = node.tagName.toLowerCase();
    const siblings = Array.from(parent.children).filter((child) => child.tagName === node!.tagName);
    const index = siblings.indexOf(node) + 1;
    parts.unshift(`${tag}:nth-of-type(${index})`);
    if (parent.id) {
      parts.unshift(`#${cssEscape(parent.id)}`);
      break;
    }
    node = parent;
  }
  return parts.join(' > ');
}

function workdayFieldLabel(el: Element): string {
  const formField =
    el.closest('[data-automation-id^="formField-"]') ||
    el.closest('[data-fkit-id]') ||
    el.closest('[data-automation-id="previousWorker"]');
  if (!formField) {
    return '';
  }
  const labels = Array.from(
    formField.querySelectorAll('[data-automation-id="formLabel"], label, legend, [id$="-label"]'),
  );
  const text = labels.map((label) => textOf(label)).find((value) => value && !/^(yes|no)$/i.test(value));
  return text || '';
}

export function questionTextFor(doc: Document, el: Element): string {
  const workdayLabel = workdayFieldLabel(el);
  const type = ((el as HTMLInputElement).type || '').toLowerCase();
  if (type === 'radio' || el.getAttribute('role') === 'radio') {
    const groupQuestion = radioGroupQuestion(doc, el);
    if (groupQuestion && groupQuestion.length >= (workdayLabel.length || 0)) {
      return groupQuestion;
    }
    if (workdayLabel) {
      return workdayLabel;
    }
    if (groupQuestion) {
      return groupQuestion;
    }
  }
  if (workdayLabel) {
    return workdayLabel;
  }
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
  if (wrapping && textOf(wrapping) && type !== 'radio') {
    return textOf(wrapping);
  }
  const previous = precedingLabel(el);
  if (previous) {
    return previous;
  }
  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) {
    return placeholder.trim();
  }
  const name = el.getAttribute('name') || el.getAttribute('id') || '';
  const nearby = el.closest('div,fieldset,li,section,p');
  if (nearby) {
    const labels = Array.from(nearby.querySelectorAll('legend, label, .label, [data-label]')).filter((label) => textOf(label));
    if (labels.length === 1) {
      return textOf(labels[0]);
    }
  }
  return name.replace(/[_-]+/g, ' ').trim();
}

function numberedRecordContainer(el: Element): Element | null {
  const attributed = el.closest(
    '[data-automation-id^="workExperience-"], [data-automation-id^="education-"], [data-automation-id*="workExperience-"], [data-automation-id*="education-"], [data-record="employment"], [data-record="education"], [data-record="website"], .experience-entry, .education-entry, .website-entry',
  );
  if (attributed && visible(attributed) && !/Section$/i.test(attributed.getAttribute('data-automation-id') || '')) {
    return attributed;
  }
  const page = el.closest('.page, [data-step], [data-automation-id="myExperiencePage"], [data-automation-id="myInformationPage"]');
  let node: Element | null = el.parentElement;
  while (node) {
    if (page && !page.contains(node) && node !== page) {
      break;
    }
    const headings = Array.from(node.querySelectorAll('h3,h4,legend')).filter(visible).map((heading) => textOf(heading));
    const numbered = headings.filter((heading) => /^(work experience|education)\s*\d+/i.test(heading));
    if (numbered.length === 1 && node.querySelector('input, textarea, select')) {
      return node;
    }
    if (page && node === page) {
      break;
    }
    node = node.parentElement;
  }
  const website = el.closest('[data-automation-id*="website"], [data-section="websites"]');
  return website && visible(website) ? website : null;
}

export function sectionContextFor(el: Element): string {
  const record = numberedRecordContainer(el);
  if (record) {
    const heading = record.querySelector('h1,h2,h3,h4,legend,[data-section-title]');
    const company = (record.querySelector('input[id*="company" i], input[name*="company" i], input.company, [data-automation-id="company"]') as HTMLInputElement | null)?.value || '';
    const title = (record.querySelector('input[id*="title" i], input[name*="title" i], input[id*="jobTitle" i], input.title, [data-automation-id="jobTitle"]') as HTMLInputElement | null)?.value || '';
    const school = (record.querySelector('input[id*="school" i], input[name*="school" i], input[id*="institution" i], input.school, [data-automation-id="school"]') as HTMLInputElement | null)?.value || '';
    return [textOf(heading), company, title, school, record.getAttribute('data-automation-id') || '']
      .filter(Boolean)
      .join(' | ')
      .slice(0, 180);
  }
  const section = el.closest('section, fieldset, [data-section], form, article');
  if (!section) {
    return '';
  }
  const heading = section.querySelector('h1,h2,h3,h4,legend,[data-section-title]');
  return textOf(heading).slice(0, 120);
}

function fieldTypeOf(el: Element): FieldType {
  const kind = detectControlKind(el);
  if (kind === 'select') return 'select';
  if (kind === 'multiselect') return 'multiselect';
  if (kind === 'custom-dropdown' || kind === 'searchable-dropdown' || kind === 'hierarchical-dropdown') {
    return 'dropdown';
  }
  if (kind === 'radio') return 'radio';
  if (kind === 'checkbox') return 'checkbox';
  if (kind === 'date') return ((el as HTMLInputElement).type || 'date') === 'month' ? 'month' : 'date';
  if (kind === 'file') return 'file';
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') {
    return 'textarea';
  }
  if ((el as HTMLElement).isContentEditable) {
    return 'contenteditable';
  }
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  if (type === 'email') return 'email';
  if (type === 'tel') return 'tel';
  if (type === 'number') return 'number';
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
    const radios = name
      ? Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape(name)}"]`))
      : Array.from(findRadioGroupContainer(doc, el)?.querySelectorAll('input[type="radio"], [role="radio"]') || []);
    return radios.map((radio) => {
      const option = (radio.closest('label')?.textContent || radio.getAttribute('aria-label') || (radio as HTMLInputElement).value || '')
        .replace(/\s+/g, ' ')
        .trim();
      return option;
    }).filter(Boolean);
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
  if (type === 'checkbox' || type === 'radio' || type === 'select' || type === 'multiselect' || type === 'dropdown') {
    return readControlValue(el);
  }
  if (type === 'contenteditable') {
    return textOf(el);
  }
  if (type === 'month' || type === 'date') {
    return readControlValue(el);
  }
  return ((el as HTMLInputElement).value || '').trim();
}

function requiredOf(el: Element): boolean {
  const question = questionTextFor(el.ownerDocument, el);
  const formField = el.closest('[data-automation-id^="formField-"]');
  const formLabel = textOf(formField?.querySelector('[data-automation-id="formLabel"], label, legend'));
  const optionalAttachment = /additional attachment|optional attachment|cover letter/i.test(`${question} ${formLabel} ${el.closest('[data-section], section, div')?.textContent?.slice(0, 80) || ''}`);
  if (optionalAttachment && !el.hasAttribute('required') && el.getAttribute('aria-required') !== 'true') {
    return false;
  }
  if ((el as HTMLInputElement).type === 'file' && /resume|cv|curriculum/i.test(`${question} ${formLabel}`)) {
    return true;
  }
  return (
    el.hasAttribute('required') ||
    el.getAttribute('aria-required') === 'true' ||
    /\*/.test(question) ||
    /\*/.test(formLabel) ||
    Boolean(formField?.querySelector('[aria-required="true"], .required, abbr[title*="required" i]'))
  );
}

function emailLooksInvalid(question: string, value: string): boolean {
  if (!/e-?mail/i.test(question) || !value.trim()) {
    return false;
  }
  return !/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(value.trim());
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
      ...queryAll(
        root,
        '[role="combobox"], [role="listbox"], [role="radio"], [contenteditable="true"], button[aria-haspopup], [aria-haspopup="listbox"], [data-uxi-widget-type="selectinput"], button[data-automation-id="phone-device-type"], button[data-automation-id="phoneType"], [data-automation-id^="formField-"] button, [data-automation-id="multiselectInputContainer"] input, input[id*="source--"]',
      ),
    ];
    for (const el of candidates) {
      if (seen.has(el)) {
        continue;
      }
      seen.add(el);
      const type = fieldTypeOf(el);
      const role = (el.getAttribute('role') || '').toLowerCase();
      if (role === 'listbox' || role === 'option' || role === 'tree') {
        continue;
      }
      if (el.tagName.toLowerCase() === 'button') {
        const kind = detectControlKind(el);
        if (kind !== 'custom-dropdown' && kind !== 'hierarchical-dropdown' && kind !== 'searchable-dropdown') {
          continue;
        }
      }
      if (el.tagName.toLowerCase() === 'input' && SKIP_INPUT_TYPES.has(((el as HTMLInputElement).type || '').toLowerCase())) {
        continue;
      }
      const automationId = (el.getAttribute('data-automation-id') || '').toLowerCase();
      if (automationId.includes('datesectionyear')) {
        continue;
      }
      const owner = el.ownerDocument || doc;
      const question = questionTextFor(owner, el);
      const idAttr = el.getAttribute('id');
      const id =
        idAttr ||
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
          el.getAttribute('aria-invalid') === 'true' ||
          Boolean(el.closest('[data-automation-id*="error"], .error, .field-error')) ||
          emailLooksInvalid(question || id, currentValue(el, type))
            ? 'invalid'
            : 'unknown',
        selector: type === 'radio' ? (idAttr ? uniqueSelector(el) : '') : uniqueSelector(el),
        manual_edit: wasManuallyEdited(id, el),
      });
    }
  }

  // Deduplicate radio groups by name.
  const radioNames = new Set<string>();
  return fields.filter((field) => {
    if (field.field_type !== 'radio') {
      return field.visibility && field.enabled;
    }
    const key = `${field.field_id}:${field.question_text}:${field.section_context}`;
    const groupKey = field.question_text + field.section_context;
    if (radioNames.has(groupKey) || radioNames.has(key)) {
      return false;
    }
    radioNames.add(groupKey);
    return field.visibility && field.enabled;
  });
}

function titleCaseEmployer(value: string): string {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function employerFromWorkdayHost(hostname: string): string {
  const host = hostname.toLowerCase();
  const tenant =
    host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/)?.[1] ||
    host.match(/^([a-z0-9-]+)\.myworkdayjobs\.com$/)?.[1] ||
    '';
  if (!tenant || /^(www|wd\d+)$/.test(tenant)) {
    return '';
  }
  return titleCaseEmployer(tenant);
}

function employerFromMetadata(doc: Document): string {
  const meta =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ||
    doc.querySelector('meta[name="application-name"]')?.getAttribute('content') ||
    doc.querySelector('meta[name="author"]')?.getAttribute('content') ||
    '';
  return meta.replace(/\s+/g, ' ').trim();
}

export function extractJobText(doc: Document, url = ''): { company: string; title: string; text: string; location: string } {
  const title =
    textOf(doc.querySelector('h1')) ||
    textOf(doc.querySelector('[data-job-title]')) ||
    doc.title;
  const pageUrl = url || doc.location?.href || '';
  let hostname = '';
  try {
    hostname = pageUrl ? new URL(pageUrl).hostname : '';
  } catch {
    hostname = '';
  }
  const company =
    textOf(doc.querySelector('[data-company]')) ||
    textOf(doc.querySelector('.company')) ||
    textOf(doc.querySelector('[data-automation-id="company"], [data-automation-id="jobPostingCompany"], [data-automation-id="companyName"]')) ||
    employerFromMetadata(doc) ||
    textOf(doc.querySelector('img[alt*="logo" i], img[alt*="careers" i]'))?.replace(/\s+(logo|careers).*$/i, '').trim() ||
    employerFromWorkdayHost(hostname) ||
    '';
  const description =
    textOf(doc.querySelector('[data-job-description], #job-description, .job-description, article')) ||
    textOf(doc.body).slice(0, 8000);
  const location =
    textOf(doc.querySelector('[data-job-location], [data-automation-id="jobLocation"], [data-automation-id="locations"]')) ||
    (textOf(doc.body).match(/\blocations?\s*[:\-]\s*([^\n|]{3,80})/i)?.[1] || '').trim();
  return { company, title, text: description, location };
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
