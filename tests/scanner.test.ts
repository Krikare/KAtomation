import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { scanDocument, detectCaptchaOrMfa } from '../src/scanner/formScanner';
import { findNextControl, findSubmitControl, detectConfirmation } from '../src/automation/navigator';

test('universal scanner reads labels, required flags, and select options', () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <section><h2>Personal details</h2>
      <label for="first_name">First name *</label>
      <input id="first_name" required />
      <label for="auth">Are you authorized to work?</label>
      <select id="auth"><option>Select</option><option>Yes</option><option>No</option></select>
    </section>
  </body></html>`);
  const fields = scanDocument(dom.window.document);
  const first = fields.find((field) => field.field_id === 'first_name');
  const auth = fields.find((field) => field.field_id === 'auth');
  assert.ok(first);
  assert.equal(first?.question_text.includes('First name'), true);
  assert.equal(first?.required, true);
  assert.deepEqual(auth?.available_options, ['Yes', 'No']);
});

test('navigator distinguishes next and submit controls', () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <button>Continue</button>
    <button>Submit Application</button>
  </body></html>`);
  const doc = dom.window.document;
  assert.equal(findNextControl(doc)?.textContent, 'Continue');
  assert.equal(findSubmitControl(doc)?.textContent, 'Submit Application');
});

test('confirmation detection requires explicit success text', () => {
  const pending = new JSDOM(`<!doctype html><html><body><p>Please review</p></body></html>`);
  assert.equal(detectConfirmation(pending.window.document).confirmed, false);
  const done = new JSDOM(`<!doctype html><html><body><p>Thank you for applying</p></body></html>`);
  assert.equal(detectConfirmation(done.window.document).confirmed, true);
});

test('captcha markup is treated as a blocker', () => {
  const dom = new JSDOM(`<!doctype html><html><body><div class="g-recaptcha"></div></body></html>`);
  assert.equal(detectCaptchaOrMfa(dom.window.document), 'CAPTCHA challenge detected.');
});
