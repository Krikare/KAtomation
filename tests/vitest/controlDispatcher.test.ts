import { beforeEach, describe, expect, it } from 'vitest';
import { detectControlKind, interactWithControl, readControlValue } from '../../src/automation/controlDispatcher';
import { fillField } from '../../src/automation/filler';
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

function decision(answer: string, fieldId: string, category = 'how_did_you_hear'): AnswerDecision {
  return {
    field_id: fieldId,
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

describe('universal field interaction dispatcher', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('types genuine text inputs', async () => {
    document.body.innerHTML = `<label for="first_name">First name</label><input id="first_name" />`;
    const input = document.getElementById('first_name') as HTMLInputElement;
    expect(detectControlKind(input)).toBe('text');
    const filled = await interactWithControl(document, input, 'Ada');
    expect(filled).toBe(true);
    expect(input.value).toBe('Ada');
  });

  it('selects native dropdown options and dispatches change', async () => {
    document.body.innerHTML = `
      <select id="device">
        <option value="">Select</option>
        <option>Mobile</option>
        <option>Landline</option>
      </select>
    `;
    const select = document.getElementById('device') as HTMLSelectElement;
    let changed = false;
    select.addEventListener('change', () => {
      changed = true;
    });
    const filled = await interactWithControl(document, select, 'Mobile');
    expect(filled).toBe(true);
    expect(select.value).toBe('Mobile');
    expect(changed).toBe(true);
  });

  it('does not treat typed searchable dropdown text as a completed selection', async () => {
    document.body.innerHTML = `
      <input id="source_search" role="combobox" aria-autocomplete="list" aria-controls="search-list" />
      <div id="search-list" role="listbox" hidden>
        <div role="option">Company Careers Site</div>
        <div role="option">LinkedIn</div>
      </div>
    `;
    const input = document.getElementById('source_search') as HTMLInputElement;
    const list = document.getElementById('search-list') as HTMLElement;
    input.addEventListener('click', () => {
      list.hidden = false;
    });
    list.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest('[role="option"]');
      if (!option) return;
      input.value = option.textContent || '';
      input.dataset.selected = option.textContent || '';
      list.hidden = true;
    });
    input.value = 'Company Careers Site';
    expect(input.dataset.selected).toBeUndefined();
    const filled = await fillField(
      document,
      field({
        field_id: 'source_search',
        question_text: 'How Did You Hear About Us?',
        field_type: 'dropdown',
        current_value: 'Company Careers Site',
      }),
      decision('Company Careers Site', 'source_search'),
    );
    expect(filled).toBe(true);
    expect(input.dataset.selected).toBe('Company Careers Site');
    expect(readControlValue(input)).toBe('Company Careers Site');
  });

  it('expands hierarchical categories and selects the nested option', async () => {
    document.body.innerHTML = `
      <button id="source" role="combobox">Select</button>
      <div id="menu" role="listbox" hidden>
        <div role="option" data-category="website" id="website">Company Website</div>
      </div>
      <div id="nested" role="listbox" hidden>
        <div role="option" id="careers">Careers Website</div>
      </div>
    `;
    const source = document.getElementById('source') as HTMLButtonElement;
    const menu = document.getElementById('menu') as HTMLElement;
    const nested = document.getElementById('nested') as HTMLElement;
    source.addEventListener('click', () => {
      menu.hidden = false;
    });
    document.getElementById('website')?.addEventListener('click', () => {
      nested.hidden = false;
    });
    document.getElementById('careers')?.addEventListener('click', () => {
      source.textContent = 'Careers Website';
      menu.hidden = true;
      nested.hidden = true;
    });
    const filled = await interactWithControl(document, source, 'Company Careers Site');
    expect(filled).toBe(true);
    expect(source.textContent).toBe('Careers Website');
  });

  it('selects the actual No radio for previous employment', async () => {
    document.body.innerHTML = `
      <fieldset>
        <legend>Have you previously worked for this company?</legend>
        <label><input id="prev_yes" type="radio" name="prev_employed" value="Yes" /> Yes</label>
        <label><input id="prev_no" type="radio" name="prev_employed" value="No" /> No</label>
      </fieldset>
    `;
    const yes = document.getElementById('prev_yes') as HTMLInputElement;
    const no = document.getElementById('prev_no') as HTMLInputElement;
    const filled = await interactWithControl(document, yes, 'No');
    expect(filled).toBe(true);
    expect(no.checked).toBe(true);
    expect(yes.checked).toBe(false);
    expect(readControlValue(yes)).toBe('No');
  });

  it('selects the actual Workday Mobile and Careers Site options', async () => {
    document.body.innerHTML = `
      <div data-automation-id="formField-phone-device-type">
        <label>Phone Device Type*</label>
        <button type="button" id="device" data-automation-id="phone-device-type">Select One</button>
        <div id="device-menu" role="listbox" hidden>
          <div role="option"><div data-automation-id="promptOption">Mobile</div></div>
        </div>
      </div>
      <div data-automation-id="formField-source">
        <label>How Did You Hear About Us?*</label>
        <input id="source--source" data-uxi-widget-type="selectinput" />
        <div id="source-selected">0 items selected</div>
        <div id="source-menu" role="listbox" hidden>
          <div role="option" data-category="website"><div data-automation-id="promptOption">Company Website</div></div>
        </div>
        <div id="source-nested" role="listbox" hidden>
          <div role="option"><div data-automation-id="promptOption">Careers Website</div></div>
        </div>
      </div>
    `;
    const device = document.getElementById('device') as HTMLButtonElement;
    const deviceMenu = document.getElementById('device-menu') as HTMLElement;
    device.addEventListener('click', () => {
      deviceMenu.hidden = false;
    });
    deviceMenu.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest('[role="option"]');
      if (!option) return;
      device.textContent = option.textContent;
      deviceMenu.hidden = true;
    });
    const source = document.getElementById('source--source') as HTMLInputElement;
    const sourceMenu = document.getElementById('source-menu') as HTMLElement;
    const nested = document.getElementById('source-nested') as HTMLElement;
    source.addEventListener('click', () => {
      sourceMenu.hidden = false;
    });
    sourceMenu.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest('[role="option"]');
      if (option?.getAttribute('data-category') === 'website') {
        nested.hidden = false;
      }
    });
    nested.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest('[role="option"]');
      if (!option) return;
      source.dataset.selected = option.textContent || '';
      document.getElementById('source-selected')!.innerHTML =
        `<span data-automation-id="selectedItem">${option.textContent}</span>`;
      sourceMenu.hidden = true;
      nested.hidden = true;
    });
    expect(detectControlKind(device)).toBe('custom-dropdown');
    expect(await interactWithControl(document, device, 'Mobile')).toBe(true);
    expect(device.textContent).toBe('Mobile');
    expect(await interactWithControl(document, source, 'Company Careers Site')).toBe(true);
    expect(source.dataset.selected).toBe('Careers Website');
  });

  it('does not select Career Fair when the verified source is Company Careers Site', async () => {
    document.body.innerHTML = `
      <label for="source">How Did You Hear About Us?</label>
      <select id="source">
        <option>Career Fair</option>
        <option>Proofpoint Career Page</option>
        <option>LinkedIn</option>
      </select>
    `;
    const source = document.getElementById('source') as HTMLSelectElement;
    expect(await interactWithControl(document, source, 'Company Careers Site')).toBe(true);
    expect(source.value).toBe('Proofpoint Career Page');
  });

  it('selects B.Tech instead of a preselected Bachelor of Science option', async () => {
    document.body.innerHTML = `
      <label for="degree">Degree</label>
      <select id="degree">
        <option>Bachelor of Science (BS)</option>
        <option>B.Tech</option>
        <option>Bachelor of Technology</option>
        <option>Bachelor of Engineering</option>
        <option>Bachelor's Degree</option>
      </select>
    `;
    const degree = document.getElementById('degree') as HTMLSelectElement;
    expect(degree.value).toBe('Bachelor of Science (BS)');
    expect(await interactWithControl(document, degree, 'B.Tech')).toBe(true);
    expect(degree.value).toBe('B.Tech');
  });
});
