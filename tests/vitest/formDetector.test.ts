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
    expect(state.workflowStage).toBe('WAITING_FOR_RESUME_UPLOAD');
  });

  it('does not treat a Workday applyFlow upload page as a fillable form', () => {
    document.body.innerHTML = `
      <section data-automation-id="applyFlow">
        <h2>Upload your resume</h2>
        <p>Autofill with Resume</p>
        <input id="resume" type="file" />
        <button>Apply Manually</button>
        <button>Next</button>
      </section>
    `;
    const state = detectApplicationForm(document, 'https://example.myworkdayjobs.com/en-US/job/apply');
    expect(state.detected).toBe(false);
    expect(state.workflowStage).toBe('WAITING_FOR_RESUME_UPLOAD');
  });

  it('recognizes a successful resume upload that remains on the upload page', () => {
    document.body.innerHTML = `
      <section data-automation-id="applyFlow">
        <h2>Autofill with Resume</h2>
        <label for="resume">Upload Resume</label>
        <input id="resume" type="file" />
        <p class="uploaded-file">ada_lovelace.pdf</p>
        <p>Successfully Uploaded!</p>
        <button>Next</button>
      </section>
    `;
    const state = detectApplicationForm(document, 'https://example.myworkdayjobs.com/en-US/job/apply');
    expect(state.detected).toBe(false);
    expect(state.workflowStage).toBe('RESUME_UPLOAD_SUCCEEDED');
  });

  it('waits while the portal is processing an uploaded resume', () => {
    document.body.innerHTML = `
      <h2>Processing resume</h2>
      <p>Processing resume. Please wait.</p>
    `;
    const state = detectApplicationForm(document, 'http://127.0.0.1:8766/workday_my_information/index.html');
    expect(state.detected).toBe(false);
    expect(state.workflowStage).toBe('WAITING_FOR_PORTAL_RESUME_PROCESSING');
  });

  it('does not wait for resume upload on My Experience when a resume is already attached', () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <h3>Work Experience</h3>
      <label for="company">Company</label>
      <input id="company" value="Northwind Labs" />
      <label for="title">Job Title</label>
      <input id="title" value="Software Intern" />
      <h3>Resume/CV</h3>
      <p class="uploaded-file">ada_lovelace.pdf</p>
      <input id="resume" type="file" />
      <h3>Additional Attachments</h3>
      <input id="attachment" type="file" />
      <button>Save and Continue</button>
    `;
    const state = detectApplicationForm(document, 'https://example.myworkdayjobs.com/en-US/job/apply');
    expect(state.detected).toBe(true);
    expect(state.workflowStage).toBe('APPLICATION_FORM_READY');
  });

  it('treats placeholder dropdown text as unanswered', () => {
    expect(hasMeaningfulValue('')).toBe(false);
    expect(hasMeaningfulValue('Select')).toBe(false);
    expect(hasMeaningfulValue('Select One')).toBe(false);
    expect(hasMeaningfulValue('0 items selected')).toBe(false);
    expect(hasMeaningfulValue('Ada')).toBe(true);
  });
});
