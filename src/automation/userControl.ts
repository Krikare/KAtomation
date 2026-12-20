const editedFields = new Set<string>();
let installed = false;
let automationBusy = false;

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
    if (target instanceof Element) {
      markFieldEdited(target);
    }
  };
  doc.addEventListener('input', onUserEdit, true);
  doc.addEventListener('change', onUserEdit, true);
  doc.addEventListener('focusin', onUserEdit, true);
}

export function resetUserControlForTests(): void {
  editedFields.clear();
  installed = false;
  automationBusy = false;
}
