import { describe, expect, it } from 'vitest';
import { detectApplicationForm, hasMeaningfulValue } from '../../src/automation/formDetector';

describe('application form detection', () => {
  it('detects a visible application form without a CV upload event', () => {
    document.body.innerHTML = `
      <h2>My Information</h2>
      <label for="first_name">First name</label>
      <input id="first_name" />
      <label for="email">Email</label>
      <input id="email" type="email" />
    `;
    const state = detectApplicationForm(document, 'http://127.0.0.1:8766/workday_my_information/index.html');
    expect(state.detected).toBe(true);
    expect(state.stage).toBe('My Information');
  });

  it('does not treat a resume-only upload screen as a fillable application form', () => {
    document.body.innerHTML = `
      <h2>Upload your resume</h2>
      <input id="resume" type="file" />
    `;
    const state = detectApplicationForm(document, 'http://127.0.0.1:8766/workday_my_information/index.html');
    expect(state.detected).toBe(false);
    expect(state.stage).toBe('cv_upload');
  });

  it('treats placeholder dropdown text as unanswered', () => {
    expect(hasMeaningfulValue('')).toBe(false);
    expect(hasMeaningfulValue('Select')).toBe(false);
    expect(hasMeaningfulValue('Ada')).toBe(true);
  });
});
