const editedFields = new Set<string>();
const sessionCorrections = new Map<string, SessionCorrection>();
let installed = false;
let automationBusy = false;

export interface SessionCorrection {
  fieldId: string;
  question: string;
  value: string;
  sectionContext: string;
}

function fieldKey(el: Element): string {
  return el.getAttribute('id') || el.getAttribute('name') || el.getAttribute('data-automation-id') || '';
}

export function setAutomationBusy(busy: boolean): void {
  automationBusy = busy;
}

export function isAutomationBusy(): boolean {
  return automationBusy;
}

export function markFieldEdited(el: Element): void {
  const key = fieldKey(el);
  if (key) {
    editedFields.add(key);
  }
  const input = el as HTMLInputElement;
  const value = (input.value || el.textContent || '').trim();
  const question =
    el.getAttribute('aria-label') ||
    el.closest('label')?.textContent ||
    el.ownerDocument.querySelector(`label[for="${key}"]`)?.textContent ||
    key;
  sessionCorrections.set(key || question, {
    fieldId: key,
    question: (question || '').replace(/\s+/g, ' ').trim(),
    value,
    sectionContext: el.closest('[data-automation-id*="workExperience"], [data-automation-id*="education"], section')?.textContent?.slice(0, 120) || '',
  });
}

export function listSessionCorrections(): SessionCorrection[] {
  return Array.from(sessionCorrections.values()).filter((item) => item.value);
}

export function wasManuallyEdited(fieldId: string, el?: Element | null): boolean {
  if (editedFields.has(fieldId)) {
    return true;
  }
  if (el) {
    const key = fieldKey(el);
    return Boolean(key && editedFields.has(key));
  }
  return false;
}

export function isUserEditing(el: Element | null): boolean {
  if (!el || typeof document === 'undefined') {
    return false;
  }
  const active = document.activeElement;
  return Boolean(active && (active === el || el.contains(active)));
}

export function installUserControlGuards(doc: Document = document): void {
  if (installed) {
    return;
  }
  installed = true;
  const onUserEdit = (event: Event) => {
    if (!event.isTrusted || automationBusy) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const input = target as HTMLInputElement;
    const value = (input.value || target.textContent || '').trim();
    if (!value || /^(select|select one|search|0 items selected)$/i.test(value)) {
      return;
    }
    markFieldEdited(target);
  };
  doc.addEventListener('input', onUserEdit, true);
  doc.addEventListener('change', onUserEdit, true);
}

export function resetUserControlForTests(): void {
  editedFields.clear();
  sessionCorrections.clear();
  installed = false;
  automationBusy = false;
}
