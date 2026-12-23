import { beforeEach, describe, expect, it } from 'vitest';
import {
  requiredConsentTargets,
  requiredConsentsSatisfied,
  resetSessionConsents,
  sessionConsentAuthorized,
  recordSessionConsent,
} from '../../src/automation/consent';

describe('voluntary consent detection', () => {
  beforeEach(() => {
    resetSessionConsents();
    document.body.innerHTML = `
      <p data-company>Proofpoint</p>
      <h2>Voluntary Disclosures</h2>
      <label>
        <input id="privacy-consent" type="checkbox" required />
        I agree to the Proofpoint privacy policy version 2026-01 *
      </label>
      <label>
        <input id="terms-consent" type="checkbox" required />
        Yes, I have read and consent to the terms and conditions. *
      </label>
      <label>
        <input id="marketing-consent" type="checkbox" />
        Send me marketing emails
      </label>
    `;
  });

  it('does not treat unchecked employer terms as satisfied', () => {
    const targets = requiredConsentTargets(document);
    expect(targets).toHaveLength(2);
    expect(targets.every((target) => target.checked)).toBe(false);
    expect(requiredConsentsSatisfied(document)).toBe(false);
    expect(targets.some((target) => /marketing/i.test(target.question))).toBe(false);
  });

  it('recognizes a manually checked consent box and records session authorization', () => {
    (document.getElementById('privacy-consent') as HTMLInputElement).checked = true;
    (document.getElementById('terms-consent') as HTMLInputElement).checked = true;
    expect(requiredConsentsSatisfied(document)).toBe(true);
    const targets = requiredConsentTargets(document);
    recordSessionConsent(targets);
    expect(sessionConsentAuthorized('privacy')).toBe(true);
    expect(sessionConsentAuthorized('terms')).toBe(true);
    expect(targets.find((target) => target.consentType === 'privacy')?.employer).toBe('Proofpoint');
    expect(targets.find((target) => target.consentType === 'privacy')?.policyVersion).toBe('2026-01');
  });
});
