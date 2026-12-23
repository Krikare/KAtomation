import { describe, expect, it } from 'vitest';
import { scanDocument } from '../../src/scanner/formScanner';
import { findFieldElement } from '../../src/automation/filler';
import { interactWithControl } from '../../src/automation/controlDispatcher';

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

  it('scans radio groups by the question text and selected label', () => {
    document.body.innerHTML = `
      <fieldset>
        <legend>Have you previously worked for this company?</legend>
        <label><input type="radio" name="prev_employed" value="Yes" /> Yes</label>
        <label><input type="radio" name="prev_employed" value="No" checked /> No</label>
      </fieldset>
    `;
    const fields = scanDocument(document);
    expect(fields).toHaveLength(1);
    expect(fields[0]?.question_text).toMatch(/previously worked/i);
    expect(fields[0]?.field_type).toBe('radio');
    expect(fields[0]?.current_value).toBe('No');
  });

  it('classifies a searchable source input as a dropdown', () => {
    document.body.innerHTML = `
      <label for="source_search">How Did You Hear About Us?</label>
      <input id="source_search" role="combobox" aria-autocomplete="list" aria-controls="search-list" />
      <div id="search-list" role="listbox">
        <div role="option">Company Careers Site</div>
      </div>
    `;
    const fields = scanDocument(document);
    expect(fields[0]?.field_type).toBe('dropdown');
  });

  it('escapes CSS-special characters in element IDs for selector lookup', () => {
    document.body.innerHTML = `
      <label for="personalInfo.firstName">First Name</label>
      <input id="personalInfo.firstName" />
    `;
    const fields = scanDocument(document);
    expect(fields).toHaveLength(1);
    const el = findFieldElement(document, fields[0]!);
    expect(el?.id).toBe('personalInfo.firstName');
  });

  it('resolves unnamed radio groups wrapped in per-option divs', async () => {
    document.body.innerHTML = `
      <div class="question-block">
        <h4>Will you require sponsorship?</h4>
        <div><label><input type="radio" value="Yes" /> Yes</label></div>
        <div><label><input type="radio" value="No" /> No</label></div>
      </div>
    `;
    const fields = scanDocument(document);
    expect(fields).toHaveLength(1);
    expect(fields[0]?.available_options).toEqual(['Yes', 'No']);
    const el = findFieldElement(document, fields[0]!);
    expect(el).not.toBeNull();
    const ok = await interactWithControl(document, el!, 'No');
    expect(ok).toBe(true);
    const radios = document.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(radios[1]?.checked).toBe(true);
  });

  it('does not leak hidden experience records into My Information section context', () => {
    document.body.innerHTML = `
      <section class="page active" data-step="info">
        <h2>My Information</h2>
        <label for="last_name">Family Name *</label>
        <input id="last_name" />
        <label for="city">City *</label>
        <input id="city" />
      </section>
      <section class="page" data-step="experience" style="display:none">
        <h2>My Experience</h2>
        <h4>Work Experience 1</h4>
        <input class="company" value="Northwind Labs" />
        <input class="school" value="Wrong School" />
      </section>
    `;
    const fields = scanDocument(document);
    const lastName = fields.find((field) => field.field_id === 'last_name');
    const city = fields.find((field) => field.field_id === 'city');
    expect(lastName?.section_context || '').not.toMatch(/work experience|wrong school|northwind/i);
    expect(city?.section_context || '').not.toMatch(/work experience|wrong school|northwind/i);
  });

  it('keeps repeated Workday records in separate section contexts without automation ids', () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <div>
        <h4>Work Experience 1</h4>
        <label>Company</label><input class="company" value="Northwind Labs" />
      </div>
      <div>
        <h4>Work Experience 2</h4>
        <label>Company</label><input class="company" value="Campus Cafe" />
      </div>
    `;
    const fields = scanDocument(document);
    expect(fields[0]?.section_context).toMatch(/Work Experience 1/);
    expect(fields[1]?.section_context).toMatch(/Work Experience 2/);
    expect(fields[0]?.section_context).not.toBe(fields[1]?.section_context);
  });

  it('uses the nearest preceding label and a unique selector for sibling fields', () => {
    document.body.innerHTML = `
      <div class="experience-entry">
        <label>Company</label><input class="company" />
        <label>Job Title</label><input class="title" />
        <label>Location</label><input class="location" />
        <label>From</label><input class="from" />
        <label>To</label><input class="to" />
        <label>Role Description</label><textarea class="description"></textarea>
      </div>
    `;
    const fields = scanDocument(document);
    expect(fields.map((field) => field.question_text)).toEqual([
      'Company',
      'Job Title',
      'Location',
      'From',
      'To',
      'Role Description',
    ]);
    const location = fields.find((field) => field.question_text === 'Location');
    const from = fields.find((field) => field.question_text === 'From');
    expect(findFieldElement(document, location!)?.className).toBe('location');
    expect(findFieldElement(document, from!)?.className).toBe('from');
  });

  it('does not copy the first field label onto later Workday controls', () => {
    document.body.innerHTML = `
      <h2>My Information</h2>
      <fieldset>
        <div data-automation-id="formField-legalName--firstName">
          <label data-automation-id="formLabel" for="legalNameSection_firstName">First Name*</label>
          <input id="legalNameSection_firstName" />
        </div>
        <div data-automation-id="formField-source">
          <label data-automation-id="formLabel">How Did You Hear About Us?*</label>
          <input id="source--source" data-uxi-widget-type="selectinput" placeholder="Search" />
        </div>
        <div data-automation-id="formField-phone-device-type">
          <label data-automation-id="formLabel">Phone Device Type*</label>
          <button type="button" data-automation-id="phone-device-type">Select One</button>
        </div>
      </fieldset>
    `;
    const fields = scanDocument(document);
    const source = fields.find((field) => /how did you hear/i.test(field.question_text));
    const device = fields.find((field) => /phone device type/i.test(field.question_text));
    expect(source?.section_context).not.toMatch(/first name/i);
    expect(device?.section_context).not.toMatch(/first name/i);
    expect(source?.current_value).toBe('');
    expect(device?.current_value).toBe('');
  });

  it('scans live Workday My Information control types', () => {
    document.body.innerHTML = `
      <div data-automation-id="formField-source">
        <label data-automation-id="formLabel">How Did You Hear About Us?*</label>
        <input id="source--source" data-uxi-widget-type="selectinput" placeholder="Search" />
        <div>0 items selected</div>
      </div>
      <div data-automation-id="formField-previousWorker">
        <label data-automation-id="formLabel">Have you previously been employed by Proofpoint?* CURRENT EMPLOYEES: Please apply via your internal Workday account instead.</label>
        <div data-automation-id="previousWorker">
          <label><input type="radio" name="previousWorker" value="true" /> Yes</label>
          <label><input type="radio" name="previousWorker" value="false" /> No</label>
        </div>
      </div>
      <div data-automation-id="formField-phone-device-type">
        <label data-automation-id="formLabel">Phone Device Type*</label>
        <button type="button" data-automation-id="phone-device-type">Select One</button>
      </div>
      <div data-automation-id="formField-emailAddress--emailAddress">
        <label data-automation-id="formLabel" for="emailAddress--emailAddress">Email*</label>
        <input id="emailAddress--emailAddress" value="not-an-email" />
      </div>
    `;
    const fields = scanDocument(document);
    const source = fields.find((field) => /how did you hear/i.test(field.question_text));
    const previous = fields.find((field) => /previously been employed/i.test(field.question_text));
    const device = fields.find((field) => /phone device type/i.test(field.question_text));
    const email = fields.find((field) => /^email/i.test(field.question_text));
    expect(source?.field_type).toBe('dropdown');
    expect(source?.current_value).toBe('');
    expect(previous?.field_type).toBe('radio');
    expect(previous?.question_text).toMatch(/Proofpoint/);
    expect(device?.field_type).toBe('dropdown');
    expect(device?.current_value).toBe('');
    expect(email?.validation_status).toBe('invalid');
  });
});
