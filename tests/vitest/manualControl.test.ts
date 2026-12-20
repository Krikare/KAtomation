import { describe, expect, it, beforeEach } from 'vitest';
import { fillField, collectValidationErrors } from '../../src/automation/filler';
import { installUserControlGuards, markFieldEdited, resetUserControlForTests } from '../../src/automation/userControl';
import type { AnswerDecision, ScannedField } from '../../src/shared/automationTypes';

function field(partial: Partial<ScannedField> & Pick<ScannedField, 'field_id' | 'question_text'>): ScannedField {
  return {
    field_type: 'text',
    available_options: [],
    required: true,
    current_value: '',
    section_context: '',
    visibility: true,
    enabled: true,
    validation_status: 'unknown',
    selector: `#${partial.field_id}`,
    ...partial,
  };
}

function decision(answer: string, category = 'phone_number'): AnswerDecision {
  return {
    field_id: 'phone',
    category,
    predicted_answer: answer,
    source: 'profile',
    confidence: 1,
    supporting_evidence: [],
    validation_status: 'ready',
    requires_user_input: false,
    abstained: false,
  };
}

describe('manual control and validation', () => {
  beforeEach(() => {
    resetUserControlForTests();
    document.body.innerHTML = '';
  });

  it('preserves a manually corrected phone number', async () => {
    document.body.innerHTML = `<label for="phone">Phone Number</label><input id="phone" />`;
    installUserControlGuards(document);
    const input = document.getElementById('phone') as HTMLInputElement;
    input.value = '9876543210';
    markFieldEdited(input);

    const filled = await fillField(
      document,
      field({
        field_id: 'phone',
        question_text: 'Phone Number',
        current_value: '+14155550199',
        validation_status: 'invalid',
      }),
      decision('1111111111'),
    );
    expect(filled).toBe(true);
    expect(input.value).toBe('9876543210');
  });

  it('does not overwrite a field while the user is editing it', async () => {
    document.body.innerHTML = `<input id="phone" />`;
    const input = document.getElementById('phone') as HTMLInputElement;
    input.value = '99999';
    input.focus();
    const filled = await fillField(
      document,
      field({ field_id: 'phone', question_text: 'Phone Number', current_value: '99999' }),
      decision('9876543210'),
    );
    expect(filled).toBe(true);
    expect(input.value).toBe('99999');
  });

  it('selects a nested careers website option without typing', async () => {
    document.body.innerHTML = `
      <button id="source" role="combobox">Select</button>
      <div id="menu" role="listbox">
        <div role="option" id="website">Company Website</div>
      </div>
      <div id="nested" role="listbox" hidden>
        <div role="option" id="careers">Careers Website</div>
      </div>
    `;
    const source = document.getElementById('source') as HTMLButtonElement;
    const nested = document.getElementById('nested') as HTMLElement;
    document.getElementById('website')?.addEventListener('click', () => {
      nested.hidden = false;
    });
    document.getElementById('careers')?.addEventListener('click', () => {
      source.textContent = 'Careers Website';
    });
    const filled = await fillField(
      document,
      field({
        field_id: 'source',
        question_text: 'How Did You Hear About Us?',
        field_type: 'dropdown',
        current_value: '',
      }),
      { ...decision('Company Careers Site', 'how_did_you_hear'), field_id: 'source' },
    );
    expect(filled).toBe(true);
    expect(source.textContent).toBe('Careers Website');
  });

  it('reads Workday required and phone-format validation messages', () => {
    document.body.innerHTML = `
      <div role="alert">How Did You Hear About Us? is required.</div>
      <div class="error">Enter a valid format for Phone Number.</div>
      <div class="error">First Name is required.</div>
      <p class="error" hidden>Please complete all required fields.</p>
    `;
    const errors = collectValidationErrors(document);
    expect(errors.some((item) => /hear about us/i.test(item))).toBe(true);
    expect(errors.some((item) => /valid format for phone number/i.test(item))).toBe(true);
    expect(errors.some((item) => /first name is required/i.test(item))).toBe(true);
    expect(errors.some((item) => /please complete all required fields/i.test(item))).toBe(false);
  });

  it('does not treat focusing an untouched empty field as a manual edit once blurred', async () => {
    document.body.innerHTML = `<input id="first_name" /><input id="other" />`;
    installUserControlGuards(document);
    const first = document.getElementById('first_name') as HTMLInputElement;
    const other = document.getElementById('other') as HTMLInputElement;
    first.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    other.focus();
    const filled = await fillField(
      document,
      field({ field_id: 'first_name', question_text: 'First name', current_value: '' }),
      { ...decision('Ada', 'first_name'), field_id: 'first_name' },
    );
    expect(filled).toBe(true);
    expect(first.value).toBe('Ada');
  });
});
