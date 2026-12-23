import { fillDateControl, isDateWidget, readMonthYear } from './dateFill';
import { degreeMatches, looksLikeDegree, matchDegreeOption } from './degreeMatch';

export type ControlKind =
  | 'text'
  | 'select'
  | 'custom-dropdown'
  | 'searchable-dropdown'
  | 'hierarchical-dropdown'
  | 'radio'
  | 'checkbox'
  | 'multiselect'
  | 'date'
  | 'readonly'
  | 'file'
  | 'unknown';

const SOURCE_EQUIVALENTS = [
  'company careers site',
  'corporate careers site',
  'careers website',
  'career page',
  'company website',
  'corporate website',
  'employer website',
  'career portal',
  'company career site',
];

function isCareerFairOption(value: string): boolean {
  return /\b(career fair|job fair|campus fair|university fair|recruiting event|career event)\b/i.test(value);
}

function isCareersSiteOption(value: string): boolean {
  const text = value.trim().toLowerCase();
  if (!text || isCareerFairOption(text)) {
    return false;
  }
  if (SOURCE_EQUIVALENTS.includes(text)) {
    return true;
  }
  return (
    /\b((company |corporate |employer )?(careers?|career) (site|website|page|portal)|company website|corporate website|employer website)\b/i.test(
      text,
    ) || /\b[\w.&-]+ career page\b/i.test(text)
  );
}

const PLACEHOLDER =
  /^(select|select\.\.\.|select one|choose|choose\.\.\.|search|type to search|--|-|n\/a|0 items selected)?$/i;

function textOf(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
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

export function sourceMatches(option: string, desired: string): boolean {
  const left = option.trim().toLowerCase();
  const right = desired.trim().toLowerCase();
  if (!left || !right) {
    return false;
  }
  if (left === right) {
    return true;
  }
  const desiredIsSource = isCareersSiteOption(right) || SOURCE_EQUIVALENTS.some((item) => right === item);
  if (desiredIsSource) {
    if (/^(company website|corporate website|employer website|website|job board|social media|other|source|job sites)$/i.test(left)) {
      return false;
    }
    return isCareersSiteOption(left);
  }
  if (isCareerFairOption(left) || isCareerFairOption(right)) {
    return left === right;
  }
  if (right === 'yes' || right === 'true') {
    return left === 'yes' || left.startsWith('yes');
  }
  if (right === 'no' || right === 'false') {
    return left === 'no' || left.startsWith('no');
  }
  if (right.includes('mobile')) {
    return left.includes('mobile') || left.includes('cell');
  }
  if (right.includes('+91') || right === '91' || right.includes('india')) {
    return left.includes('+91') || left.includes('india') || left === '91';
  }
  if (looksLikeDegree(left) || looksLikeDegree(right)) {
    return degreeMatches(option, desired) || degreeMatches(desired, option);
  }
  return left.includes(right) || right.includes(left);
}

function nearbyListbox(el: Element): Element | null {
  const controls = el.getAttribute('aria-controls') || el.getAttribute('list');
  if (controls) {
    const list = el.ownerDocument.getElementById(controls);
    if (list) {
      return list;
    }
  }
  const container = el.closest('[data-automation-id*="formField"], [data-uxi-widget-type], .select, .dropdown, fieldset');
  return container?.querySelector('[role="listbox"], [role="tree"], [data-automation-id*="promptOption"], [data-automation-id*="prompt"]') || null;
}

function questionLooksLikeDropdown(el: Element): boolean {
  const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''} ${el.id || ''} ${el.getAttribute('name') || ''}`;
  const wrapping = el.closest('label')?.textContent || '';
  const nearby = el.closest('div,fieldset,section')?.querySelector('label, legend, [data-automation-id="formLabel"]')?.textContent || '';
  const automation = `${el.getAttribute('data-automation-id') || ''} ${el.id || ''} ${el.closest('[data-automation-id^="formField-"]')?.getAttribute('data-automation-id') || ''}`;
  return /how did you hear|source|country phone code|device type|previously worked|former employee|phone-device-type|selectinput/i.test(
    `${label} ${wrapping} ${nearby} ${automation}`,
  );
}

export function detectControlKind(el: Element): ControlKind {
  if (el instanceof HTMLInputElement && el.type === 'file') {
    return 'file';
  }
  if (el instanceof HTMLSelectElement) {
    return el.multiple ? 'multiselect' : 'select';
  }
  if (el instanceof HTMLInputElement && (el.type === 'radio' || el.getAttribute('role') === 'radio')) {
    return 'radio';
  }
  if (el.getAttribute('role') === 'radio') {
    return 'radio';
  }
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    return 'checkbox';
  }
  if (el instanceof HTMLInputElement && (el.type === 'date' || el.type === 'month')) {
    return 'date';
  }
  if (isDateWidget(el)) {
    return 'date';
  }

  const role = (el.getAttribute('role') || '').toLowerCase();
  const hasPopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
  const autocomplete = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
  const widget = `${el.getAttribute('data-automation-id') || ''} ${el.getAttribute('data-uxi-widget-type') || ''} ${el.closest('[data-uxi-widget-type]')?.getAttribute('data-uxi-widget-type') || ''}`.toLowerCase();
  const listbox = nearbyListbox(el);
  const buttonText = textOf(el);
  const looksDropdown =
    role === 'combobox' ||
    role === 'listbox' ||
    hasPopup === 'listbox' ||
    hasPopup === 'menu' ||
    hasPopup === 'tree' ||
    autocomplete === 'list' ||
    autocomplete === 'both' ||
    /select|dropdown|combobox|multiselect|prompt|selectinput|phone-device-type|phonetype/.test(widget) ||
    Boolean(listbox) ||
    (el instanceof HTMLInputElement && questionLooksLikeDropdown(el)) ||
    (el.tagName.toLowerCase() === 'button' &&
      (questionLooksLikeDropdown(el) || PLACEHOLDER.test(buttonText) || /select one/i.test(buttonText)));

  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && (el.readOnly || el.disabled) && !looksDropdown) {
    return 'readonly';
  }

  if (looksDropdown) {
    const formField = el.closest('[data-automation-id^="formField-"]');
    const hierarchical =
      Boolean(listbox?.querySelector('[data-category], [aria-haspopup="true"], [role="treeitem"]')) ||
      Boolean(formField?.querySelector('[role="tree"], [data-category], [aria-haspopup="tree"]')) ||
      /source|how did you hear/i.test(
        `${el.id || ''} ${el.getAttribute('data-automation-id') || ''} ${formField?.textContent || ''}`,
      );
    if (el instanceof HTMLInputElement && !el.readOnly) {
      return 'searchable-dropdown';
    }
    return hierarchical ? 'hierarchical-dropdown' : 'custom-dropdown';
  }

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return 'text';
  }
  if ((el as HTMLElement).isContentEditable) {
    return 'text';
  }
  if (el.tagName.toLowerCase() === 'button' && (hasPopup || role === 'combobox')) {
    return 'custom-dropdown';
  }
  return 'unknown';
}

function optionNodes(doc: Document, control?: Element): HTMLElement[] {
  const roots: Array<Document | Element> = [];
  if (control) {
    const list = nearbyListbox(control);
    if (list) {
      roots.push(list);
    }
    const owned = control.getAttribute('aria-controls') || control.getAttribute('aria-owns');
    if (owned) {
      const node = doc.getElementById(owned);
      if (node) {
        roots.push(node);
      }
    }
  }
  const scope = roots[0] || doc;
  return Array.from(
    scope.querySelectorAll(
      '[role="option"], [role="treeitem"], [data-automation-id="promptOption"], [data-automation-id*="promptOption"], [data-automation-id="menuItem"], [role="listbox"] li, [role="menu"] [role="menuitem"], .select-option',
    ),
  ).filter(visible) as HTMLElement[];
}

async function waitForOptions(
  doc: Document,
  timeoutMs = 1600,
  previous: string[] = [],
  control?: Element,
): Promise<HTMLElement[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const options = optionNodes(doc, control);
    const labels = options.map((opt) => optionLabel(opt));
    if (options.length > 0 && (previous.length === 0 || labels.some((label) => !previous.includes(label)))) {
      return options;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  const scoped = optionNodes(doc, control);
  return scoped.length > 0 ? scoped : optionNodes(doc);
}

function optionLabel(el: Element): string {
  return textOf(el) || el.getAttribute('aria-label') || '';
}

function optionClickTarget(el: HTMLElement): HTMLElement {
  return (
    (el.querySelector('[data-automation-id="promptOption"], [data-automation-id*="promptOption"]') as HTMLElement | null) ||
    el
  );
}

function workdayPromptSelection(el: Element): string {
  const formField = el.closest('[data-automation-id^="formField-"], [data-automation-id="multiselectInputContainer"]') || el.parentElement;
  if (!formField) {
    return '';
  }
  const selected = Array.from(
    formField.querySelectorAll(
      '[data-automation-id="selectedItem"], [data-automation-id*="selectedItem"], [data-automation-id="promptAriaInstruction"]',
    ),
  )
    .map((node) => textOf(node))
    .filter((text) => text && !PLACEHOLDER.test(text) && !/items selected/i.test(text));
  if (selected.length > 0) {
    return selected[0] || '';
  }
  const nearby = textOf(formField);
  if (/0 items selected/i.test(nearby)) {
    return '';
  }
  return '';
}

function isCategoryOption(el: HTMLElement): boolean {
  const label = optionLabel(el).toLowerCase();
  return (
    el.getAttribute('aria-haspopup') === 'true' ||
    el.getAttribute('aria-expanded') !== null ||
    el.getAttribute('data-category') !== null ||
    /^(company website|corporate website|job board|social media|other|website|source|job sites)$/i.test(label)
  );
}

function selectedValue(el: Element): string {
  if (el instanceof HTMLSelectElement) {
    return el.selectedOptions[0]?.text.trim() || el.value;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return el.value.trim();
  }
  return textOf(el) || el.getAttribute('aria-label') || '';
}

function valueAccepted(el: Element, desired: string): boolean {
  const current = selectedValue(el);
  if (!current || PLACEHOLDER.test(current)) {
    return false;
  }
  return sourceMatches(current, desired);
}

async function fillNativeSelect(select: HTMLSelectElement, value: string): Promise<boolean> {
  const options = Array.from(select.options);
  const degreeChoice = looksLikeDegree(value)
    ? matchDegreeOption(
        value,
        options.map((opt) => opt.text.trim()).filter(Boolean),
      )
    : null;
  const match =
    options.find((opt) => opt.text.trim() === value || opt.value === value) ||
    (degreeChoice ? options.find((opt) => opt.text.trim() === degreeChoice) : undefined) ||
    options.find((opt) => sourceMatches(opt.text, value) || sourceMatches(opt.value, value));
  if (!match) {
    return false;
  }
  match.selected = true;
  select.value = match.value || match.text;
  dispatch(select);
  return sourceMatches(select.selectedOptions[0]?.text || select.value, value);
}

function radioGroup(doc: Document, el: Element): Element[] {
  if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
    return Array.from(doc.querySelectorAll(`input[type="radio"][name="${cssEscape(el.name)}"]`));
  }
  const explicit = el.closest('fieldset, [role="radiogroup"], [data-automation-id*="radio"]');
  if (explicit) {
    return Array.from(explicit.querySelectorAll('input[type="radio"], [role="radio"]'));
  }
  let current: Element | null = el.parentElement;
  while (current && current !== doc.body) {
    const radios = Array.from(current.querySelectorAll('input[type="radio"], [role="radio"]'));
    if (radios.length >= 2) {
      return radios;
    }
    current = current.parentElement;
  }
  return [el];
}

function radioLabel(radio: Element): string {
  return (
    radio.closest('label')?.textContent ||
    radio.getAttribute('aria-label') ||
    (radio as HTMLInputElement).value ||
    textOf(radio)
  )
    .replace(/\s+/g, ' ')
    .trim();
}

async function fillRadioGroup(doc: Document, el: Element, value: string): Promise<boolean> {
  const radios = radioGroup(doc, el);
  const target = radios.find((radio) => sourceMatches(radioLabel(radio), value));
  if (!target) {
    return false;
  }
  const clickable = (target.closest('label') || target) as HTMLElement;
  clickable.click();
  if (target instanceof HTMLInputElement) {
    target.checked = true;
  } else {
    target.setAttribute('aria-checked', 'true');
  }
  dispatch(target);
  if (target instanceof HTMLInputElement) {
    return target.checked && sourceMatches(radioLabel(target), value);
  }
  return target.getAttribute('aria-checked') === 'true';
}

async function fillCheckbox(el: Element, value: string): Promise<boolean> {
  const box = el as HTMLInputElement;
  const shouldCheck = /^(yes|true|1|on)$/i.test(value);
  if (box.checked !== shouldCheck) {
    box.click();
  }
  box.checked = shouldCheck;
  dispatch(box);
  return box.checked === shouldCheck;
}

async function fillMultiSelect(select: HTMLSelectElement, value: string): Promise<boolean> {
  const wanted = value.split(/[,;|]/).map((item) => item.trim()).filter(Boolean);
  let matched = 0;
  for (const option of Array.from(select.options)) {
    const on = wanted.some((item) => sourceMatches(option.text, item));
    option.selected = on;
    if (on) {
      matched += 1;
    }
  }
  dispatch(select);
  return matched > 0;
}

function pickOption(options: HTMLElement[], value: string, allowCategory = false): HTMLElement | undefined {
  const labels = options.map((opt) => optionLabel(opt));
  const degreeChoice = looksLikeDegree(value) ? matchDegreeOption(value, labels) : null;
  return (
    options.find((opt) => optionLabel(opt).toLowerCase() === value.toLowerCase()) ||
    (degreeChoice ? options.find((opt) => optionLabel(opt) === degreeChoice) : undefined) ||
    options.find((opt) => (allowCategory || !isCategoryOption(opt)) && sourceMatches(optionLabel(opt), value))
  );
}

async function fillDropdown(doc: Document, el: Element, value: string, searchable: boolean): Promise<boolean> {
  const control = el as HTMLElement;
  control.click();
  let options = await waitForOptions(doc, 1600, [], control);

  if (searchable && el instanceof HTMLInputElement && !el.readOnly) {
    setNativeValue(el, value);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const filtered = await waitForOptions(doc, 800, [], control);
    if (filtered.length > 0 && pickOption(filtered, value)) {
      options = filtered;
    } else if (filtered.length === 0 || !pickOption(filtered, value)) {
      setNativeValue(el, '');
      await new Promise((resolve) => setTimeout(resolve, 80));
      const resetOptions = await waitForOptions(doc, 600, [], control);
      if (resetOptions.length > 0) {
        options = resetOptions;
      } else if (filtered.length > 0) {
        options = filtered;
      }
    }
  }

  let match = pickOption(options, value);
  if (!match) {
    const categories = options.filter(
      (opt) => isCategoryOption(opt) || /website|career|company|corporate|portal/.test(optionLabel(opt).toLowerCase()),
    );
    for (const category of categories) {
      const before = optionNodes(doc, control).map((opt) => optionLabel(opt));
      category.click();
      const nested = await waitForOptions(doc, 900, before, control);
      match =
        pickOption(nested, value) ||
        nested.find((opt) => sourceMatches(optionLabel(opt), value) && !isCategoryOption(opt));
      if (match) {
        break;
      }
    }
  }
  if (!match) {
    return false;
  }
  optionClickTarget(match).click();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const optionText = optionLabel(match);
  if (el instanceof HTMLInputElement) {
    if (!sourceMatches(el.value, optionText)) {
      setNativeValue(el, optionText);
    }
    el.dataset.selected = optionText;
  }
  const selected = readControlValue(control) || selectedValue(control);
  const listOpen = optionNodes(doc, control).length > 0 && control.getAttribute('aria-expanded') === 'true';
  if (listOpen && !valueAccepted(control, optionText) && !valueAccepted(control, value)) {
    return false;
  }
  if (searchable && el instanceof HTMLInputElement) {
    const chosen = el.dataset.selected || selected;
    return Boolean(chosen) && (sourceMatches(chosen, optionText) || sourceMatches(chosen, value) || sourceMatches(optionText, value));
  }
  return valueAccepted(control, optionText) || valueAccepted(control, value) || sourceMatches(selected, optionText);
}

export async function interactWithControl(doc: Document, el: Element, value: string): Promise<boolean> {
  const kind = detectControlKind(el);
  if (kind === 'file' || kind === 'readonly') {
    return Boolean(selectedValue(el));
  }
  if (kind === 'select' && el instanceof HTMLSelectElement) {
    return fillNativeSelect(el, value);
  }
  if (kind === 'multiselect' && el instanceof HTMLSelectElement) {
    return fillMultiSelect(el, value);
  }
  if (kind === 'radio') {
    return fillRadioGroup(doc, el, value);
  }
  if (kind === 'checkbox') {
    return fillCheckbox(el, value);
  }
  if (kind === 'date') {
    return fillDateControl(el, value);
  }
  if (kind === 'custom-dropdown' || kind === 'hierarchical-dropdown' || kind === 'searchable-dropdown') {
    const searchable = kind === 'searchable-dropdown' || (el instanceof HTMLInputElement && !el.readOnly);
    return fillDropdown(doc, el, value, searchable);
  }
  if (kind === 'text') {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el.readOnly || el.disabled) {
        return Boolean(el.value);
      }
      if (isDateWidget(el) || /^\d{1,2}\/\d{4}$/.test(value) || /^\d{4}-\d{2}$/.test(value)) {
        return fillDateControl(el, value);
      }
      setNativeValue(el, value);
      return el.value === value;
    }
    if ((el as HTMLElement).isContentEditable) {
      (el as HTMLElement).textContent = value;
      dispatch(el);
      return textOf(el).includes(value.slice(0, 12));
    }
  }
  return false;
}

export function readControlValue(el: Element): string {
  const kind = detectControlKind(el);
  if (kind === 'radio') {
    const radios = radioGroup(el.ownerDocument, el);
    const checked = radios.find(
      (radio) => (radio instanceof HTMLInputElement && radio.checked) || radio.getAttribute('aria-checked') === 'true',
    );
    return checked ? radioLabel(checked) : '';
  }
  if (kind === 'checkbox' && el instanceof HTMLInputElement) {
    return el.checked ? el.value || 'yes' : '';
  }
  if (kind === 'select' || kind === 'multiselect') {
    return selectedValue(el);
  }
  if (kind === 'date') {
    return readMonthYear(el);
  }
  if (kind === 'custom-dropdown' || kind === 'searchable-dropdown' || kind === 'hierarchical-dropdown') {
    const promptValue = workdayPromptSelection(el);
    if (promptValue) {
      return promptValue;
    }
    if (el instanceof HTMLInputElement && el.dataset.selected) {
      return el.dataset.selected;
    }
    const current = selectedValue(el);
    return PLACEHOLDER.test(current) ? '' : current;
  }
  return selectedValue(el);
}
