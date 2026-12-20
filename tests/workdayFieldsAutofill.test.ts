import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autofillWorkdayEmail,
  autofillWorkdayFields,
  autofillWorkdayLastName,
  detectWorkdayAccountEmailDisplay,
  findWorkdayEmailField,
  findWorkdayLastNameField,
} from '../src/adapters/workdayAdapter';
import { STORAGE_KEYS } from '../src/shared/constants';
import { getWorkdayBasicProfileValues } from '../src/storage/profileStorage';

interface MockInputOptions {
  id?: string;
  name?: string;
  type?: string;
  value?: string;
  disabled?: boolean;
  readOnly?: boolean;
  hidden?: boolean;
  attrs?: Record<string, string>;
  labelText?: string;
}

interface MockInputHandle {
  element: HTMLInputElement;
  events: Array<{ type: string; bubbles: boolean }>;
}

function createMockInput(opts: MockInputOptions = {}): MockInputHandle {
  const events: Array<{ type: string; bubbles: boolean }> = [];
  const attrs: Record<string, string> = { ...(opts.attrs ?? {}) };
  if (opts.type !== undefined) attrs.type = opts.type;

  const el = {
    tagName: 'INPUT',
    id: opts.id ?? '',
    name: opts.name ?? '',
    type: opts.type ?? 'text',
    value: opts.value ?? '',
    disabled: Boolean(opts.disabled),
    readOnly: Boolean(opts.readOnly),
    hidden: Boolean(opts.hidden),
    _labelText: opts.labelText ?? '',
    getAttribute(attrName: string) {
      return attrName in attrs ? attrs[attrName] : null;
    },
    closest() {
      return null;
    },
    focus() {},
    dispatchEvent(event: Event) {
      events.push({ type: event.type, bubbles: event.bubbles });
      return true;
    },
  };

  return {
    element: el as unknown as HTMLInputElement,
    events,
  };
}

function createMockWorkdayDoc(
  inputs: MockInputHandle[],
  extraSelectorMatches: string[] = ['[data-automation-id="workdayApplication"]'],
): Document {
  const matchesSelector = (el: HTMLInputElement, selector: string): boolean => {
    const rawEl = el as unknown as {
      getAttribute: (name: string) => string | null;
      id: string;
      name: string;
      type: string;
    };
    if (selector === 'input') return true;
    const attrMatch = selector.match(/^input\[([a-zA-Z0-9-]+)="([^"]+)"\]$/);
    if (attrMatch?.[1] && attrMatch[2]) {
      const attrName = attrMatch[1];
      const expected = attrMatch[2];
      if (attrName === 'id') return rawEl.id === expected;
      if (attrName === 'name') return rawEl.name === expected;
      if (attrName === 'type') return (rawEl.getAttribute('type') ?? rawEl.type) === expected;
      return rawEl.getAttribute(attrName) === expected;
    }
    return false;
  };

  return {
    querySelector(selector: string) {
      if (extraSelectorMatches.includes(selector)) {
        return { getAttribute: () => null } as unknown as Element;
      }

      const labelMatch = selector.match(/^label\[for="(.+)"\]$/);
      if (labelMatch?.[1]) {
        const targetId = labelMatch[1].replace(/\\(.)/g, '$1');
        const matched = inputs.find((item) => item.element.id === targetId);
        const labelText = (matched?.element as unknown as { _labelText?: string })?._labelText;
        if (labelText) {
          return { textContent: labelText } as unknown as Element;
        }
        return null;
      }

      const found = inputs.find((item) => matchesSelector(item.element, selector));
      return (found?.element as unknown as Element) ?? null;
    },
    querySelectorAll(selector: string) {
      return inputs
        .filter((item) => matchesSelector(item.element, selector))
        .map((item) => item.element as unknown as Element);
    },
  } as unknown as Document;
}

const WORKDAY_APPLY_URL = 'https://acme.wd5.myworkdayjobs.com/en-US/jobs/job/123/apply';

test('Last Name: identifies legalNameSection_lastName, ignores First Name, and fires bubbling input/change events', () => {
  const firstName = createMockInput({
    id: 'legalName--firstName',
    name: 'legalName--firstName',
    attrs: { 'data-automation-id': 'legalNameSection_firstName', autocomplete: 'given-name' },
    labelText: 'First Name *',
  });
  const lastName = createMockInput({
    id: 'legalName--lastName',
    name: 'legalName--lastName',
    attrs: { 'data-automation-id': 'legalNameSection_lastName', autocomplete: 'family-name' },
    labelText: 'Last Name *',
  });

  const doc = createMockWorkdayDoc([firstName, lastName]);
  const res = autofillWorkdayLastName(doc, WORKDAY_APPLY_URL, '  Lovelace  ');

  assert.equal(res.ok, true);
  assert.equal(res.status, 'filled');
  assert.equal(lastName.element.value, 'Lovelace');
  assert.equal(firstName.element.value, '');
  assert.deepEqual(lastName.events, [
    { type: 'input', bubbles: true },
    { type: 'change', bubbles: true },
  ]);
});

test('Last Name: rejects First Name / emergency contact / ambiguous candidates and skips existing value', () => {
  const onlyFirstName = createMockInput({
    id: 'firstName',
    name: 'firstName',
    attrs: { 'data-automation-id': 'legalNameSection_firstName', autocomplete: 'given-name' },
    labelText: 'First Name',
  });
  const emergencyLastName = createMockInput({
    id: 'emergencyLastName',
    name: 'emergencyLastName',
    labelText: 'Emergency Contact Last Name',
  });
  const docNoLast = createMockWorkdayDoc([onlyFirstName, emergencyLastName]);
  const notFound = autofillWorkdayLastName(docNoLast, WORKDAY_APPLY_URL, 'Lovelace');
  assert.equal(notFound.ok, false);
  assert.equal(notFound.status, 'field_not_found');
  assert.equal(onlyFirstName.element.value, '');
  assert.equal(emergencyLastName.element.value, '');

  // Ambiguous Last Name inputs
  const ln1 = createMockInput({ id: 'input-10', labelText: 'Last Name' });
  const ln2 = createMockInput({ id: 'input-11', labelText: 'Family Name' });
  const docAmbig = createMockWorkdayDoc([ln1, ln2]);
  const ambig = autofillWorkdayLastName(docAmbig, WORKDAY_APPLY_URL, 'Lovelace');
  assert.equal(ambig.ok, false);
  assert.equal(ambig.status, 'field_ambiguous');
  assert.equal(ln1.element.value, '');
  assert.equal(ln2.element.value, '');

  // Missing Last Name value
  const lnValid = createMockInput({ id: 'lastName', name: 'lastName', labelText: 'Last Name' });
  const docValid = createMockWorkdayDoc([lnValid]);
  const missing = autofillWorkdayLastName(docValid, WORKDAY_APPLY_URL, '   ');
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'missing_value');

  // Existing Last Name value preserved
  lnValid.element.value = 'ExistingLast';
  const populated = autofillWorkdayLastName(docValid, WORKDAY_APPLY_URL, 'Lovelace');
  assert.equal(populated.ok, false);
  assert.equal(populated.status, 'already_populated');
  assert.equal(lnValid.element.value, 'ExistingLast');
});

test('Email: identifies primary email, rejects secondary/alternate/emergency emails and ambiguous fields', () => {
  const secondaryEmail = createMockInput({
    id: 'secondaryEmail',
    name: 'secondaryEmail',
    type: 'email',
    attrs: { autocomplete: 'email' },
    labelText: 'Secondary Email Address',
  });
  const emergencyEmail = createMockInput({
    id: 'emergencyEmail',
    name: 'emergencyEmail',
    type: 'email',
    labelText: 'Emergency Contact Email',
  });
  const primaryEmail = createMockInput({
    id: 'email',
    name: 'email',
    type: 'email',
    attrs: { 'data-automation-id': 'email', autocomplete: 'email' },
    labelText: 'Email Address *',
  });

  const doc = createMockWorkdayDoc([secondaryEmail, emergencyEmail, primaryEmail]);
  const lookup = findWorkdayEmailField(doc);
  assert.equal(lookup.status, 'found');
  if (lookup.status === 'found') {
    assert.equal(lookup.element.id, 'email');
  }

  const res = autofillWorkdayEmail(doc, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(res.ok, true);
  assert.equal(res.status, 'filled');
  assert.equal(primaryEmail.element.value, 'ada@analytical.org');
  assert.equal(secondaryEmail.element.value, '');
  assert.equal(emergencyEmail.element.value, '');
  assert.deepEqual(primaryEmail.events, [
    { type: 'input', bubbles: true },
    { type: 'change', bubbles: true },
  ]);

  // Ambiguous emails (two unlabelled email inputs)
  const e1 = createMockInput({ id: 'input-a', type: 'email' });
  const e2 = createMockInput({ id: 'input-b', type: 'email' });
  const docAmbig = createMockWorkdayDoc([e1, e2]);
  const ambig = autofillWorkdayEmail(docAmbig, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(ambig.ok, false);
  assert.equal(ambig.status, 'field_ambiguous');
  assert.equal(e1.element.value, '');
  assert.equal(e2.element.value, '');

  // Missing Email value & Existing Email preserved
  const singleEmailDoc = createMockWorkdayDoc([
    createMockInput({ id: 'email', type: 'email', value: '' }),
  ]);
  const missingEmail = autofillWorkdayEmail(singleEmailDoc, WORKDAY_APPLY_URL, '');
  assert.equal(missingEmail.ok, false);
  assert.equal(missingEmail.status, 'missing_value');

  const populatedEmailInput = createMockInput({
    id: 'email',
    type: 'email',
    value: 'keep@example.com',
  });
  const populatedDoc = createMockWorkdayDoc([populatedEmailInput]);
  const populated = autofillWorkdayEmail(populatedDoc, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(populated.ok, false);
  assert.equal(populated.status, 'already_populated');
  assert.equal(populatedEmailInput.element.value, 'keep@example.com');
});

test('Shared safety: rejects hidden, disabled, readonly inputs and handles dynamic label-matched fields', () => {
  const hiddenLast = createMockInput({
    id: 'lastName-hidden',
    name: 'lastName',
    hidden: true,
  });
  const disabledEmail = createMockInput({
    id: 'email-disabled',
    name: 'email',
    type: 'email',
    disabled: true,
  });
  const readonlyFirst = createMockInput({
    id: 'firstName-ro',
    name: 'firstName',
    readOnly: true,
  });
  const dynamicLast = createMockInput({
    id: 'input-dynamic-22',
    labelText: 'Last Name *',
  });
  const dynamicEmail = createMockInput({
    id: 'input-dynamic-23',
    type: 'email',
    labelText: 'Email Address',
  });

  const doc = createMockWorkdayDoc([
    hiddenLast,
    disabledEmail,
    readonlyFirst,
    dynamicLast,
    dynamicEmail,
  ]);

  const lookupLast = findWorkdayLastNameField(doc);
  assert.equal(lookupLast.status, 'found');
  if (lookupLast.status === 'found') {
    assert.equal(lookupLast.element.id, 'input-dynamic-22');
  }

  const batch = autofillWorkdayFields(doc, WORKDAY_APPLY_URL, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@analytical.org',
  });

  assert.equal(batch.ok, true);
  assert.equal(batch.results.length, 3);
  assert.equal(batch.results[0]?.status, 'field_not_found'); // readonly First Name skipped
  assert.equal(batch.results[1]?.status, 'filled'); // dynamic Last Name filled
  assert.equal(batch.results[2]?.status, 'filled'); // dynamic Email filled
  assert.equal(readonlyFirst.element.value, '');
  assert.equal(hiddenLast.element.value, '');
  assert.equal(disabledEmail.element.value, '');
  assert.equal(dynamicLast.element.value, 'Lovelace');
  assert.equal(dynamicEmail.element.value, 'ada@analytical.org');
});

test('Batch autofill: independent per-field results and blocked on unsupported/non-application pages', () => {
  const firstName = createMockInput({
    id: 'legalName--firstName',
    value: 'AlreadyHere',
    attrs: { 'data-automation-id': 'legalNameSection_firstName' },
  });
  const lastName = createMockInput({
    id: 'legalName--lastName',
    attrs: { 'data-automation-id': 'legalNameSection_lastName' },
  });
  const email = createMockInput({
    id: 'email',
    type: 'email',
    attrs: { 'data-automation-id': 'email' },
  });

  const doc = createMockWorkdayDoc([firstName, lastName, email]);
  const batch = autofillWorkdayFields(doc, WORKDAY_APPLY_URL, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: '',
  });

  assert.equal(batch.ok, true);
  assert.equal(batch.results[0]?.status, 'already_populated');
  assert.equal(batch.results[1]?.status, 'filled');
  assert.equal(batch.results[2]?.status, 'missing_value');
  assert.equal(firstName.element.value, 'AlreadyHere');
  assert.equal(lastName.element.value, 'Lovelace');
  assert.equal(email.element.value, '');

  // Unsupported Greenhouse URL
  const ghBlocked = autofillWorkdayFields(
    doc,
    'https://boards.greenhouse.io/acme/jobs/123/apply',
    { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@analytical.org' },
  );
  assert.equal(ghBlocked.ok, false);
  assert.ok(ghBlocked.results.every((r) => r.status === 'unsupported_page'));
});

test('Storage getWorkdayBasicProfileValues: reads First Name, Last Name, Email and handles missing/errors', async () => {
  const originalChrome = (globalThis as Record<string, unknown>).chrome;
  let storedData: Record<string, unknown> = {};
  let shouldThrow = false;

  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        async get(key: string) {
          if (shouldThrow) throw new Error('storage read failed');
          return key in storedData ? { [key]: storedData[key] } : {};
        },
      },
    },
  };

  try {
    storedData = {};
    const missing = await getWorkdayBasicProfileValues();
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.status, 'missing_profile');

    storedData = {
      [STORAGE_KEYS.USER_PROFILE]: {
        personal: {
          firstName: '  Ada ',
          lastName: ' Lovelace ',
          email: ' ada@analytical.org ',
        },
      },
    };
    const valid = await getWorkdayBasicProfileValues();
    assert.deepEqual(valid, {
      ok: true,
      values: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@analytical.org',
      },
    });

    shouldThrow = true;
    const errRes = await getWorkdayBasicProfileValues();
    assert.equal(errRes.ok, false);
    if (!errRes.ok) assert.equal(errRes.status, 'storage_error');
  } finally {
    if (originalChrome === undefined) {
      delete (globalThis as Record<string, unknown>).chrome;
    } else {
      (globalThis as Record<string, unknown>).chrome = originalChrome;
    }
  }
});

test('Workday Account Email: recognizes plain-text account email in Workday Email Address section without modifying it', () => {
  const firstName = createMockInput({
    id: 'legalName--firstName',
    attrs: { 'data-automation-id': 'legalNameSection_firstName' },
  });
  const lastName = createMockInput({
    id: 'legalName--lastName',
    attrs: { 'data-automation-id': 'legalNameSection_lastName' },
  });

  const emailSection = {
    tagName: 'DIV',
    id: 'account-email-section',
    textContent: 'Email Address candidate.account@workday-user.org',
    getAttribute(attr: string) {
      return attr === 'data-automation-id' ? 'formField-email' : null;
    },
    querySelectorAll() {
      return [];
    },
  } as unknown as Element;

  const doc = {
    querySelector(selector: string) {
      if (selector === '[data-automation-id="workdayApplication"]') {
        return { getAttribute: () => null } as unknown as Element;
      }
      if (selector === '[data-automation-id="formField-email"]') {
        return emailSection;
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === '[data-automation-id="formField-email"]') {
        return [emailSection];
      }
      if (selector === 'input') {
        return [firstName.element, lastName.element];
      }
      if (selector === 'input[data-automation-id="legalNameSection_firstName"]') {
        return [firstName.element];
      }
      if (selector === 'input[data-automation-id="legalNameSection_lastName"]') {
        return [lastName.element];
      }
      return [];
    },
  } as unknown as Document;

  const accountDetection = detectWorkdayAccountEmailDisplay(doc);
  assert.equal(accountDetection.found, true);

  const batch = autofillWorkdayFields(doc, WORKDAY_APPLY_URL, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@analytical.org',
  });

  assert.equal(batch.ok, true);
  assert.equal(batch.results[0]?.status, 'filled');
  assert.equal(batch.results[1]?.status, 'filled');
  assert.equal(batch.results[2]?.ok, true);
  assert.equal(batch.results[2]?.status, 'account_email_present');
  assert.equal(batch.results[2]?.message, 'Already provided by Workday.');
  assert.equal(firstName.element.value, 'Ada');
  assert.equal(lastName.element.value, 'Lovelace');
  assert.equal(emailSection.textContent, 'Email Address candidate.account@workday-user.org');
});

test('Workday Account Email: recognizes label + sibling plain-text Email Address without data-automation-id', () => {
  const emailValueNode = {
    tagName: 'DIV',
    textContent: 'signed.in.user@example.org',
    getAttribute: () => null,
    querySelectorAll: () => [],
  } as unknown as Element;

  const emailLabelNode = {
    tagName: 'LABEL',
    textContent: 'Email Address',
    nextElementSibling: emailValueNode,
    parentElement: null,
    getAttribute: () => null,
  } as unknown as Element;

  const doc = {
    querySelector(selector: string) {
      if (selector === '[data-automation-id="workdayApplication"]') {
        return { getAttribute: () => null } as unknown as Element;
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === 'label') {
        return [emailLabelNode];
      }
      return [];
    },
  } as unknown as Document;

  const emailResult = autofillWorkdayEmail(doc, WORKDAY_APPLY_URL, '');
  assert.equal(emailResult.ok, true);
  assert.equal(emailResult.status, 'account_email_present');
  assert.equal(emailResult.message, 'Already provided by Workday.');
});

test('Workday Account Email: rejects unrelated emails on the page and returns field_not_found when no email section exists', () => {
  const recruiterEmailBlock = {
    tagName: 'DIV',
    textContent: 'Recruiter Email jane.recruiter@acme.com',
    getAttribute(attr: string) {
      return attr === 'data-automation-id' ? 'recruiterEmail' : null;
    },
    querySelectorAll: () => [],
  } as unknown as Element;

  const emergencyLabel = {
    tagName: 'LABEL',
    textContent: 'Emergency Contact Email',
    nextElementSibling: {
      tagName: 'DIV',
      textContent: 'parent@example.com',
      getAttribute: () => null,
      querySelectorAll: () => [],
    },
    getAttribute: () => null,
  } as unknown as Element;

  const footerParagraph = {
    tagName: 'P',
    textContent: 'Need help? Contact support@acme.com for accommodations.',
    getAttribute: () => null,
  } as unknown as Element;

  const doc = {
    querySelector(selector: string) {
      if (selector === '[data-automation-id="workdayApplication"]') {
        return { getAttribute: () => null } as unknown as Element;
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === 'label') return [emergencyLabel];
      if (selector === 'p') return [footerParagraph];
      if (selector === '[data-automation-id="email"]') return [recruiterEmailBlock];
      return [];
    },
  } as unknown as Document;

  const detection = detectWorkdayAccountEmailDisplay(doc);
  assert.equal(detection.found, false);

  const emailResult = autofillWorkdayEmail(doc, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(emailResult.ok, false);
  assert.equal(emailResult.status, 'field_not_found');
});

test('Workday Account Email: preserves editable email autofill even when account email text also appears', () => {
  const editableEmail = createMockInput({
    id: 'email',
    name: 'email',
    type: 'email',
    attrs: { 'data-automation-id': 'email', autocomplete: 'email' },
    labelText: 'Email Address',
  });

  const accountBannerLabel = {
    tagName: 'LABEL',
    textContent: 'Account Email',
    nextElementSibling: {
      tagName: 'DIV',
      textContent: 'account@example.org',
      getAttribute: () => null,
      querySelectorAll: () => [],
    },
    getAttribute: () => null,
  } as unknown as Element;

  const doc = {
    querySelector(selector: string) {
      if (selector === '[data-automation-id="workdayApplication"]') {
        return { getAttribute: () => null } as unknown as Element;
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === 'input[data-automation-id="email"]' || selector === 'input') {
        return [editableEmail.element];
      }
      if (selector === 'label') {
        return [accountBannerLabel];
      }
      return [];
    },
  } as unknown as Document;

  const res = autofillWorkdayEmail(doc, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(res.ok, true);
  assert.equal(res.status, 'filled');
  assert.equal(editableEmail.element.value, 'ada@analytical.org');
});

test('Workday Account Email: recognizes minified React DOM (no space in concatenated textContent) and nested div/h3/span wrappers', () => {
  // Case 1: [data-automation-id="formField-email"] with minified React child elements (no whitespace in parent textContent)
  const labelLeaf = {
    tagName: 'LABEL',
    textContent: 'Email Address',
    children: [],
    getAttribute: () => 'formLabel',
  } as unknown as Element;
  const emailLeaf = {
    tagName: 'DIV',
    textContent: 'karthik@example.com',
    children: [],
    getAttribute: () => 'promptOption',
  } as unknown as Element;
  const minifiedSection = {
    tagName: 'DIV',
    textContent: 'Email Addresskarthik@example.com',
    getAttribute: (attr: string) => (attr === 'data-automation-id' ? 'formField-email' : null),
    querySelectorAll(sel: string) {
      if (sel === '*') return [labelLeaf, emailLeaf];
      return [];
    },
  } as unknown as Element;

  const minifiedDoc = {
    querySelector: (sel: string) =>
      sel === '[data-automation-id="workdayApplication"]'
        ? ({ getAttribute: () => null } as unknown as Element)
        : null,
    querySelectorAll: (sel: string) =>
      sel === '[data-automation-id="formField-email"]' ? [minifiedSection] : [],
  } as unknown as Document;

  const res1 = autofillWorkdayEmail(minifiedDoc, WORKDAY_APPLY_URL, 'karthik@example.com');
  assert.equal(res1.ok, true);
  assert.equal(res1.status, 'account_email_present');
  assert.equal(res1.message, 'Already provided by Workday.');

  // Case 2: Nested wrapper with <h3>Email Address</h3> in a label-wrap div and nested <p> in value-wrap div (no <label> or data-automation-id)
  const nestedEmailText = {
    tagName: 'P',
    textContent: 'nested.user@example.org',
    children: [],
    getAttribute: () => null,
  } as unknown as Element;
  const valueWrapper = {
    tagName: 'DIV',
    textContent: 'nested.user@example.org',
    children: [nestedEmailText],
    getAttribute: () => null,
    querySelectorAll: (sel: string) => (sel === '*' ? [nestedEmailText] : []),
  } as unknown as Element;
  const headingLabel = {
    tagName: 'H3',
    textContent: 'Email Address',
    children: [],
    nextElementSibling: null,
    parentElement: null as unknown as Element | null,
    getAttribute: () => null,
  } as unknown as Element & { parentElement: Element | null };
  const labelWrapper = {
    tagName: 'DIV',
    textContent: 'Email Address',
    children: [headingLabel],
    nextElementSibling: valueWrapper,
    parentElement: null as unknown as Element | null,
    getAttribute: () => null,
    querySelectorAll: () => [],
  } as unknown as Element & { parentElement: Element | null };
  const fieldRow = {
    tagName: 'DIV',
    textContent: 'Email Addressnested.user@example.org',
    children: [labelWrapper, valueWrapper],
    getAttribute: () => null,
    querySelectorAll: (sel: string) =>
      sel === '*' ? [labelWrapper, headingLabel, valueWrapper, nestedEmailText] : [],
  } as unknown as Element;
  headingLabel.parentElement = labelWrapper;
  labelWrapper.parentElement = fieldRow;

  const nestedDoc = {
    querySelector: (sel: string) =>
      sel === '[data-automation-id="workdayApplication"]'
        ? ({ getAttribute: () => null } as unknown as Element)
        : null,
    querySelectorAll: (sel: string) => (sel === 'h3' ? [headingLabel] : []),
  } as unknown as Document;

  const res2 = autofillWorkdayEmail(nestedDoc, WORKDAY_APPLY_URL, '');
  assert.equal(res2.ok, true);
  assert.equal(res2.status, 'account_email_present');
  assert.equal(res2.message, 'Already provided by Workday.');
});

test('Workday Account Email: rejects hidden sections and email sections inside emergency/recruiter ancestors', () => {
  const hiddenSection = {
    tagName: 'DIV',
    hidden: true,
    textContent: 'Email Address hidden@example.com',
    getAttribute: (attr: string) => (attr === 'data-automation-id' ? 'formField-email' : null),
    querySelectorAll: () => [],
  } as unknown as Element;

  const ariaHiddenSection = {
    tagName: 'DIV',
    textContent: 'Email Address invisible@example.com',
    style: { display: 'none' },
    getAttribute: (attr: string) => {
      if (attr === 'data-automation-id') return 'email';
      if (attr === 'aria-hidden') return 'true';
      return null;
    },
    querySelectorAll: () => [],
  } as unknown as Element;

  const emergencyAncestor = {
    tagName: 'SECTION',
    getAttribute: (attr: string) =>
      attr === 'data-automation-id' ? 'emergencyContactSection' : null,
    parentElement: null,
  } as unknown as Element;

  const emergencyLabel = {
    tagName: 'LABEL',
    textContent: 'Email Address',
    parentElement: emergencyAncestor,
    nextElementSibling: {
      tagName: 'DIV',
      textContent: 'contact@example.com',
      getAttribute: () => null,
      querySelectorAll: () => [],
    },
    getAttribute: () => null,
  } as unknown as Element;

  const doc = {
    querySelector: (sel: string) =>
      sel === '[data-automation-id="workdayApplication"]'
        ? ({ getAttribute: () => null } as unknown as Element)
        : null,
    querySelectorAll(sel: string) {
      if (sel === '[data-automation-id="formField-email"]') return [hiddenSection];
      if (sel === '[data-automation-id="email"]') return [ariaHiddenSection];
      if (sel === 'label') return [emergencyLabel];
      return [];
    },
  } as unknown as Document;

  assert.equal(detectWorkdayAccountEmailDisplay(doc).found, false);
  const res = autofillWorkdayEmail(doc, WORKDAY_APPLY_URL, 'ada@analytical.org');
  assert.equal(res.ok, false);
  assert.equal(res.status, 'field_not_found');
});
