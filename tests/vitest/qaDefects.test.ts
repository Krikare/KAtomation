import { describe, expect, it } from 'vitest';
import { detectApplicationForm, isApplicationChoiceModal, requiredResumeMissing } from '../../src/automation/formDetector';
import { extractJobText } from '../../src/scanner/formScanner';
import { findAddButton } from '../../src/automation/experienceReconcile';
import { fieldIsSatisfied } from '../../src/automation/filler';
import { scanDocument } from '../../src/scanner/formScanner';
import { isFormSettled, hasLoadingIndicator } from '../../src/automation/formReadiness';

describe('QA defect regressions', () => {
  it('does not treat an application-choice modal as a resume upload page', () => {
    document.body.innerHTML = `
      <h1>AI Research Intern</h1>
      <div role="dialog" aria-label="Start Your Application">
        <h2>Start Your Application</h2>
        <button>Autofill with Resume</button>
        <button>Apply Manually</button>
        <button>Use My Last Application</button>
      </div>
    `;
    expect(isApplicationChoiceModal(document)).toBe(true);
    const state = detectApplicationForm(document, 'https://proofpoint.wd5.myworkdayjobs.com/en-US/job/apply');
    expect(state.workflowStage).not.toBe('WAITING_FOR_RESUME_UPLOAD');
    expect(state.detected).toBe(false);
  });

  it('detects a missing required Resume/CV on My Experience', () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <label for="company">Company</label>
      <input id="company" value="Northwind Labs" />
      <h3>Resume/CV *</h3>
      <div data-automation-id="file-upload-drop-zone">Drop your resume here</div>
      <input id="resume-file" type="file" required />
      <h3>Additional Attachments</h3>
      <input id="attachment-file" type="file" />
    `;
    expect(requiredResumeMissing(document)).toBe(true);
    expect(detectApplicationForm(document, 'https://example.myworkdayjobs.com/apply').workflowStage).toBe('WAITING_FOR_RESUME_UPLOAD');
  });

  it('accepts an existing uploaded CV and ignores optional attachments', () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <label for="company">Company</label>
      <input id="company" value="Northwind Labs" />
      <h3>Resume/CV</h3>
      <p class="uploaded-file">ada_lovelace.pdf</p>
      <input id="resume-file" type="file" />
      <h3>Additional Attachments</h3>
      <input id="attachment-file" type="file" />
    `;
    expect(requiredResumeMissing(document)).toBe(false);
    const files = scanDocument(document).filter((field) => field.field_type === 'file');
    const resume = files.find((field) => /resume/i.test(field.question_text + field.field_id));
    const optional = files.find((field) => /attachment/i.test(field.question_text + field.field_id));
    expect(resume && fieldIsSatisfied(document, resume)).toBe(true);
    expect(optional && fieldIsSatisfied(document, optional)).toBe(true);
  });

  it('finds empty Work Experience and Education Add buttons by heading', () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <div>
        <h3>Work Experience</h3>
        <button id="add-button">Add</button>
      </div>
      <div>
        <h3>Education</h3>
        <button id="add-button">Add</button>
      </div>
      <div>
        <h3>Websites</h3>
        <button id="add-button">Add</button>
      </div>
    `;
    const employment = findAddButton(document, 'employment');
    const education = findAddButton(document, 'education');
    expect(employment?.parentElement?.textContent).toMatch(/Work Experience/);
    expect(education?.parentElement?.textContent).toMatch(/Education/);
    expect(employment).not.toBe(education);
  });

  it('resolves the Workday tenant employer without a global Proofpoint hardcode', () => {
    document.body.innerHTML = `<h1>AI Research Intern</h1>`;
    const proofpoint = extractJobText(document, 'https://proofpoint.wd5.myworkdayjobs.com/en-US/ProofpointCareers/job/123');
    const other = extractJobText(document, 'https://acme.wd1.myworkdayjobs.com/en-US/job/123');
    expect(proofpoint.company).toBe('Proofpoint');
    expect(other.company).toBe('Acme');
  });

  it('treats a spinner as unsettled and a rendered empty form as settled', () => {
    document.body.innerHTML = `<div data-automation-id="loadingSpinner" role="progressbar">Loading application</div>`;
    expect(hasLoadingIndicator(document)).toBe(true);
    expect(isFormSettled(document)).toBe(false);
    document.body.innerHTML = `
      <h2>My Information</h2>
      <button data-automation-id="pageFooterNextButton">Save and Continue</button>
    `;
    expect(isFormSettled(document)).toBe(true);
  });
});
