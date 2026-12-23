const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

export interface MonthYear {
  month: string;
  year: string;
}

function padMonth(value: number): string {
  return String(value).padStart(2, '0');
}

export function parseMonthYear(value: string): MonthYear | null {
  const text = (value || '').trim();
  if (!text || /present|current|now/i.test(text)) {
    return null;
  }
  const iso = text.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
  if (iso?.[1] && iso[2]) {
    return { year: iso[1], month: iso[2] };
  }
  const slash = text.match(/^(\d{1,2})\/(\d{4})$/);
  if (slash?.[1] && slash[2]) {
    return { month: padMonth(Number(slash[1])), year: slash[2] };
  }
  const named = text.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
  const namedMonth = named?.[1];
  const namedYear = named?.[2];
  if (namedMonth && namedYear) {
    const index = MONTH_NAMES.findIndex((name) => name.startsWith(namedMonth.toLowerCase().slice(0, 3)));
    if (index >= 0) {
      return { month: padMonth(index + 1), year: namedYear };
    }
  }
  const yearOnly = text.match(/^(\d{4})$/);
  if (yearOnly?.[1]) {
    return { month: '', year: yearOnly[1] };
  }
  return null;
}

export function formatMonthYear(value: MonthYear): string {
  if (value.month && value.year) {
    return `${value.month}/${value.year}`;
  }
  return value.year || '';
}

function dateRoot(el: Element): Element {
  return (
    el.closest('[data-automation-id^="formField-"]') ||
    el.closest('[data-automation-id*="date" i]') ||
    el.closest('fieldset, div') ||
    el
  );
}

export function monthInput(root: Element): HTMLInputElement | null {
  return root.querySelector(
    'input[data-automation-id="dateSectionMonth-input"], input[aria-label*="month" i], input[placeholder*="MM" i], input[id*="month" i]',
  );
}

export function yearInput(root: Element): HTMLInputElement | null {
  return root.querySelector(
    'input[data-automation-id="dateSectionYear-input"], input[aria-label*="year" i], input[placeholder*="YYYY" i], input[id*="year" i]',
  );
}

export function isDateWidget(el: Element): boolean {
  const root = dateRoot(el);
  if (monthInput(root) && yearInput(root)) {
    return true;
  }
  if (el instanceof HTMLInputElement && (el.type === 'month' || el.type === 'date')) {
    return true;
  }
  const hint = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-automation-id') || ''}`;
  return /mm\s*\/\s*yyyy|datesection/i.test(hint);
}

export function readMonthYear(el: Element): string {
  const root = dateRoot(el);
  const month = monthInput(root);
  const year = yearInput(root);
  if (month && year) {
    const monthValue = (month.value || '').trim();
    const yearValue = (year.value || '').trim();
    if (!monthValue && !yearValue) {
      return '';
    }
    if (monthValue && yearValue) {
      return `${monthValue.padStart(2, '0')}/${yearValue}`;
    }
    return `${monthValue}${yearValue}`.trim();
  }
  if (el instanceof HTMLInputElement) {
    return (el.value || '').trim();
  }
  return '';
}

function setNative(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.dispatchEvent(new Event('blur', { bubbles: true }));
}

function acceptedMonthYear(el: Element, expected: MonthYear): boolean {
  const current = parseMonthYear(readMonthYear(el));
  if (!current) {
    return false;
  }
  if (expected.year && current.year !== expected.year) {
    return false;
  }
  if (expected.month && current.month !== expected.month) {
    return false;
  }
  return Boolean(current.year);
}

export async function fillDateControl(el: Element, value: string): Promise<boolean> {
  if (/present|current|now/i.test(value)) {
    const root = dateRoot(el);
    const month = monthInput(root);
    const year = yearInput(root);
    if (month && year) {
      return false;
    }
    if (el instanceof HTMLInputElement) {
      setNative(el, 'Present');
      return /present/i.test(el.value);
    }
    return false;
  }
  const parsed = parseMonthYear(value);
  if (!parsed || !parsed.year) {
    return false;
  }
  const root = dateRoot(el);
  const month = monthInput(root);
  const year = yearInput(root);
  if (month && year) {
    if (parsed.month) {
      setNative(month, parsed.month);
      if (month.value !== parsed.month && month.value !== String(Number(parsed.month))) {
        setNative(month, String(Number(parsed.month)));
      }
    }
    setNative(year, parsed.year);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return acceptedMonthYear(el, parsed);
  }
  if (el instanceof HTMLInputElement && el.type === 'month') {
    setNative(el, `${parsed.year}-${parsed.month || '01'}`);
    return el.value.startsWith(parsed.year) && (!parsed.month || el.value.endsWith(parsed.month));
  }
  if (el instanceof HTMLInputElement && el.type === 'date') {
    return false;
  }
  if (el instanceof HTMLInputElement) {
    const placeholder = `${el.placeholder || ''} ${el.getAttribute('aria-label') || ''}`;
    const formatted = /yyyy-mm/i.test(placeholder) ? `${parsed.year}-${parsed.month}` : formatMonthYear(parsed);
    setNative(el, formatted);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return acceptedMonthYear(el, parsed) || el.value === formatted;
  }
  return false;
}

export function monthYearEquivalent(left: string, right: string): boolean {
  const a = parseMonthYear(left);
  const b = parseMonthYear(right);
  if (!a || !b) {
    return left.trim() === right.trim();
  }
  return a.year === b.year && (!a.month || !b.month || a.month === b.month);
}

export { MONTHS };
