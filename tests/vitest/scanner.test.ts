import { describe, expect, it } from 'vitest';
import { scanDocument } from '../../src/scanner/formScanner';

describe('form scanner', () => {
  it('captures aria labels on unknown layouts', () => {
    document.body.innerHTML = `
      <input aria-label="Given name" id="given" />
      <input aria-label="Surname" id="surname" />
    `;
    const fields = scanDocument(document);
    expect(fields.map((field) => field.question_text)).toEqual(['Given name', 'Surname']);
  });

  it('ignores fields on hidden application pages', () => {
    document.body.innerHTML = `
      <section class="page" style="display:none">
        <label for="years">Total years of experience</label>
        <input id="years" />
      </section>
      <section class="page">
        <label for="first_name">First name</label>
        <input id="first_name" />
      </section>
    `;
    const fields = scanDocument(document);
    expect(fields.map((field) => field.field_id)).toEqual(['first_name']);
  });
});
