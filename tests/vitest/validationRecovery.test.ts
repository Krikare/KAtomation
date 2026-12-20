import { describe, expect, it } from 'vitest';
import { blockingValidationErrors, collectValidationErrors, errorMentionsField } from '../../src/automation/filler';
import { recordFieldDiagnostic, redactPersonalInformation } from '../../src/automation/diagnostics';
import type { ScannedField } from '../../src/shared/automationTypes';

describe('validation recovery and diagnostics', () => {
  it('collects Workday error-summary messages for the four live fields', () => {
    document.body.innerHTML = `
      <div data-automation-id="errorHeading">Errors Found</div>
      <div data-automation-id="errorMessage">How Did You Hear About Us? is required and must have a value.</div>
      <div data-automation-id="errorMessage">Have you previously been employed by Proofpoint? is required and must have a value.</div>
      <div data-automation-id="errorMessage">Email has an invalid email address format.</div>
      <div data-automation-id="errorMessage">Phone Device Type is required and must have a value.</div>
      <div class="warning">Please check the capitalization of Family Name.</div>
    `;
    const errors = collectValidationErrors(document);
    expect(errors.some((text) => /how did you hear/i.test(text))).toBe(true);
    expect(errors.some((text) => /previously been employed/i.test(text))).toBe(true);
    expect(errors.some((text) => /invalid email/i.test(text))).toBe(true);
    expect(errors.some((text) => /phone device type/i.test(text))).toBe(true);
    expect(blockingValidationErrors(document).some((text) => /capitali[sz]ation/i.test(text))).toBe(false);
  });

  it('maps error-summary text back to the scanned control', () => {
    const field: ScannedField = {
      field_id: 'email',
      question_text: 'Email*',
      field_type: 'text',
      available_options: [],
      required: true,
      current_value: 'bad',
      section_context: '',
      visibility: true,
      enabled: true,
      validation_status: 'invalid',
      selector: '#email',
    };
    expect(errorMentionsField(['Email has an invalid email address format.'], field)).toBe(true);
  });

  it('redacts personal information in field diagnostics', () => {
    expect(redactPersonalInformation('filled ada.lovelace@example.com and +91 9876543210')).toContain('[redacted-email]');
    expect(redactPersonalInformation('filled ada.lovelace@example.com and +91 9876543210')).toContain('[redacted-phone]');
    recordFieldDiagnostic({
      detectedQuestion: 'Email',
      predictedCategory: 'email',
      answerSource: 'profile',
      controlType: 'text',
      interactionAction: 'fill',
      verification: 'unsuccessful',
      failureReason: 'Website rejected ada.lovelace@example.com',
    });
  });
});
