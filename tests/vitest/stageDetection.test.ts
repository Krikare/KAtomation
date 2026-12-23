import { describe, expect, it } from 'vitest';
import { detectActiveStage, isFinalReviewPage } from '../../src/automation/stageDetection';
import { reviewPageReady } from '../../src/automation/reviewAudit';
import { evaluateReadyToSubmit } from '../../src/automation/completionGate';
import { isReviewStage } from '../../src/automation/navigator';

const LIVE_PROGRESS_DOM = `
  <h2 hidden>Review</h2>
  <section hidden>
    <h2>Review</h2>
    <button>Submit Application</button>
  </section>
  <h1>AI Research Intern</h1>
  <nav aria-label="Application progress" data-automation-id="progressBar">
    <span>Autofill with Resume</span>
    <span data-automation-id="progressBarActiveStep" aria-current="step">My Information</span>
    <span>My Experience</span>
    <span>Application Questions</span>
    <span>Voluntary Disclosures</span>
    <span>Review</span>
  </nav>
  <section data-automation-id="contactInformationPage">
    <h3 data-automation-id="pageHeaderTitleText">My Information</h3>
    <label for="family">Family Name</label>
    <input id="family" value="PSK" />
    <label for="country">Country</label>
    <select id="country"><option>Select One</option><option>India</option></select>
    <button data-automation-id="pageFooterNextButton">Save and Continue</button>
  </section>
`;

describe('active Workday stage detection', () => {
  it('identifies My Information when every progress label and a hidden Review heading are present', () => {
    document.body.innerHTML = LIVE_PROGRESS_DOM;
    const stage = detectActiveStage(document);
    expect(stage.kind).toBe('my_information');
    expect(stage.label).toBe('My Information');
    expect(stage.reviewActive).toBe(false);
    expect(isReviewStage(document)).toBe(false);
    expect(reviewPageReady(document)).toBe(false);
    expect(isFinalReviewPage(document)).toBe(false);
  });

  it('does not treat a missing heading as Review', () => {
    document.body.innerHTML = `
      <nav aria-label="Application progress">
        <span>Autofill with Resume</span>
        <span>My Information</span>
        <span>Review</span>
      </nav>
      <section data-automation-id="contactInformationPage">
        <label for="email">Email</label>
        <input id="email" />
        <button>Next</button>
      </section>
    `;
    expect(detectActiveStage(document).kind).not.toBe('review');
    expect(reviewPageReady(document)).toBe(false);
  });

  it('requires positive Review evidence before classifying the final page', () => {
    document.body.innerHTML = `
      <nav aria-label="Application progress">
        <span>My Information</span>
        <span data-automation-id="progressBarActiveStep" aria-current="step">Review</span>
      </nav>
      <section data-step="review">
        <h2>Review</h2>
        <div class="review-row"><span class="review-label">Family Name</span><span class="review-value">Lovelace</span></div>
        <button>Submit Application</button>
      </section>
    `;
    const stage = detectActiveStage(document);
    expect(stage.kind).toBe('review');
    expect(stage.reviewActive).toBe(true);
    expect(reviewPageReady(document)).toBe(true);
  });
});

describe('READY_TO_SUBMIT gate', () => {
  const base = {
    reviewActive: true,
    submitVisible: true,
    auditPairCount: 4,
    mismatchCount: 0,
    unresolvedRequired: 0,
    consentAuthorized: true,
    sessionId: 'sess_current',
    verificationSessionId: 'sess_current',
  };

  it('rejects empty scans, inactive review, stale sessions, and missing consent', () => {
    expect(evaluateReadyToSubmit({ ...base, auditPairCount: 0 }).ok).toBe(false);
    expect(evaluateReadyToSubmit({ ...base, reviewActive: false }).ok).toBe(false);
    expect(evaluateReadyToSubmit({ ...base, verificationSessionId: 'sess_old' }).ok).toBe(false);
    expect(evaluateReadyToSubmit({ ...base, consentAuthorized: false }).ok).toBe(false);
    expect(evaluateReadyToSubmit({ ...base, submitVisible: false }).ok).toBe(false);
    expect(evaluateReadyToSubmit(base).ok).toBe(true);
  });
});
