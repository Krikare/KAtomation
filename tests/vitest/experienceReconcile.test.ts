import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/backend', () => ({
  backendJson: async () => ({
    employment: [{ id: 'emp_1', company: 'Northwind Labs', job_title: 'Software Intern' }],
    education: [{ id: 'edu_1', institution: 'RGUKT Basar', degree: 'B.Tech' }],
    links: { portfolio_url: 'https://portfolio.example/ada' },
  }),
}));

import {
  discoverExperienceRecords,
  portfolioWebsiteSatisfied,
  reconcileExperienceRecords,
  resetExperienceReconcileState,
  verifyExperienceReconciliation,
} from '../../src/automation/experienceReconcile';

const profile = {
  employment: [{ id: 'emp_1', company: 'Northwind Labs', job_title: 'Software Intern' }],
  education: [{ id: 'edu_1', institution: 'RGUKT Basar', degree: 'B.Tech' }],
  links: { portfolio_url: 'https://portfolio.example/ada' },
};

function liveMarkup(options: { jobs?: number; schools?: number; delay?: number; extras?: boolean } = {}): void {
  const jobs = options.jobs ?? 0;
  const schools = options.schools ?? 0;
  document.body.innerHTML = `
    <h2>My Experience</h2>
    <div>
      <h3>Work Experience</h3>
      <div id="jobs"></div>
      <button type="button" id="add-job">Add</button>
    </div>
    <div>
      <h3>Education</h3>
      <div id="schools"></div>
      <button type="button" id="add-school">Add</button>
    </div>
    <p id="job-adds">0</p>
    <p id="school-adds">0</p>
  `;
  const addJob = (company = '', title = '') => {
    const index = document.querySelectorAll('#jobs .panel').length + 1;
    const wrap = document.createElement('div');
    wrap.className = 'panel';
    wrap.innerHTML = `<h4>Work Experience ${index}</h4><button type="button" class="delete-job">Delete</button>
      <label>Company</label><input class="company" value="${company}" />
      <label>Job Title</label><input class="title" value="${title}" />`;
    wrap.querySelector('.delete-job')?.addEventListener('click', () => wrap.remove());
    document.getElementById('jobs')?.appendChild(wrap);
  };
  const addSchool = (school = '', degree = '') => {
    const index = document.querySelectorAll('#schools .panel').length + 1;
    const wrap = document.createElement('div');
    wrap.className = 'panel';
    wrap.innerHTML = `<h4>Education ${index}</h4><button type="button" class="delete-school">Delete</button>
      <label>School or University</label><input class="school" value="${school}" />
      <label>Degree</label><input class="degree" value="${degree}" />`;
    wrap.querySelector('.delete-school')?.addEventListener('click', () => wrap.remove());
    document.getElementById('schools')?.appendChild(wrap);
  };
  document.getElementById('add-job')?.addEventListener('click', () => {
    document.getElementById('job-adds')!.textContent = String(Number(document.getElementById('job-adds')!.textContent) + 1);
    window.setTimeout(() => addJob(), options.delay ?? 0);
  });
  document.getElementById('add-school')?.addEventListener('click', () => {
    document.getElementById('school-adds')!.textContent = String(Number(document.getElementById('school-adds')!.textContent) + 1);
    window.setTimeout(() => addSchool(), options.delay ?? 0);
  });
  for (let i = 0; i < jobs; i += 1) {
    addJob(i === 0 ? 'Northwind Labs' : '', i === 0 ? 'Software Intern' : '');
  }
  for (let i = 0; i < schools; i += 1) {
    addSchool(i === 0 ? 'RGUKT Basar' : '', i === 0 ? 'B.Tech' : '');
  }
  if (options.extras) {
    addJob();
    addSchool();
  }
}

describe('idempotent experience reconciliation', () => {
  beforeEach(() => {
    resetExperienceReconcileState();
  });

  it('discovers a prefilled education panel that uses a degree select and Delete button', () => {
    document.body.innerHTML = `
      <section data-automation-id="myExperiencePage">
        <h2>My Experience</h2>
        <div>
          <h3>Education</h3>
          <div id="schools">
            <div class="panel">
              <h4>Education 1</h4>
              <button type="button" class="delete-school">Delete</button>
              <label>School or University</label><input class="school" value="Wrong School" />
              <label>Degree</label>
              <select class="degree">
                <option>Bachelor of Science (BS)</option>
                <option>B.Tech</option>
              </select>
            </div>
          </div>
          <button type="button" id="add-school">Add Another</button>
        </div>
      </section>
    `;
    expect(discoverExperienceRecords(document, 'education')).toHaveLength(1);
  });

  it('reuses a prefilled record whose company, title, school, or degree is incorrect', async () => {
    liveMarkup({ jobs: 1, schools: 1 });
    const company = document.querySelector('.company') as HTMLInputElement;
    const title = document.querySelector('.title') as HTMLInputElement;
    const school = document.querySelector('.school') as HTMLInputElement;
    const degree = document.querySelector('.degree') as HTMLInputElement;
    company.value = 'Wrong Company';
    title.value = 'Wrong Title';
    school.value = 'Wrong School';
    degree.value = 'Bachelor of Science (BS)';
    const result = await reconcileExperienceRecords(document, profile);
    expect(result.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('0');
    expect(document.getElementById('school-adds')?.textContent).toBe('0');
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(1);
    expect(document.querySelectorAll('#schools .panel')).toHaveLength(1);
  });

  it('does not click Add when one employment and education record already exist', async () => {
    liveMarkup({ jobs: 1, schools: 1 });
    const result = await reconcileExperienceRecords(document, profile);
    expect(result.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('0');
    expect(document.getElementById('school-adds')?.textContent).toBe('0');
    expect(discoverExperienceRecords(document, 'employment')).toHaveLength(1);
    expect(discoverExperienceRecords(document, 'education')).toHaveLength(1);
  });

  it('clicks Add exactly once for each missing verified record', async () => {
    liveMarkup();
    const result = await reconcileExperienceRecords(document, profile);
    expect(result.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('1');
    expect(document.getElementById('school-adds')?.textContent).toBe('1');
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(1);
    expect(document.querySelectorAll('#schools .panel')).toHaveLength(1);
  });

  it('waits for delayed record rendering before any later Add', async () => {
    liveMarkup({ delay: 250 });
    const result = await reconcileExperienceRecords(document, profile);
    expect(result.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('1');
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(1);
  });

  it('does not create duplicates across repeated scans or concurrent reconciliation', async () => {
    liveMarkup({ delay: 150 });
    const [first, second] = await Promise.all([
      reconcileExperienceRecords(document, profile),
      reconcileExperienceRecords(document, profile),
    ]);
    const third = await reconcileExperienceRecords(document, profile);
    expect(first.ok && second.ok && third.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('1');
    expect(document.getElementById('school-adds')?.textContent).toBe('1');
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(1);
  });

  it('creates one container per verified profile record', async () => {
    liveMarkup();
    const result = await reconcileExperienceRecords(document, {
      employment: [
        { company: 'Northwind Labs', job_title: 'Software Intern' },
        { company: 'Campus Cafe', job_title: 'Barista' },
      ],
      education: [
        { institution: 'RGUKT Basar', degree: 'B.Tech' },
        { institution: 'University of London', degree: 'MSc' },
      ],
    });
    expect(result.ok).toBe(true);
    expect(document.getElementById('job-adds')?.textContent).toBe('2');
    expect(document.getElementById('school-adds')?.textContent).toBe('2');
  });

  it('removes empty automation duplicates and keeps a genuine user-created record conflict paused', async () => {
    liveMarkup({ jobs: 1, schools: 1, extras: true });
    const cleaned = await reconcileExperienceRecords(document, profile);
    expect(cleaned.ok).toBe(true);
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(1);
    expect(document.querySelector('.company')?.value).toBe('Northwind Labs');

    liveMarkup({ jobs: 1, schools: 1 });
    const extra = document.createElement('div');
    extra.className = 'panel';
    extra.innerHTML = `<h4>Work Experience 2</h4><button type="button">Delete</button>
      <label>Company</label><input class="company" value="Campus Cafe" />
      <label>Job Title</label><input class="title" value="Barista" />`;
    document.getElementById('jobs')?.appendChild(extra);
    const conflict = await reconcileExperienceRecords(document, profile);
    expect(conflict.ok).toBe(false);
    expect(conflict.reason).toMatch(/cannot be identified as automation duplicates/);
    expect(document.querySelectorAll('#jobs .panel')).toHaveLength(2);
  });

  it('treats a single portfolio URL as unique even when website roots overlap', async () => {
    document.body.innerHTML = `
      <h2>My Experience</h2>
      <div data-automation-id="workExperienceSection">
        <h3>Work Experience</h3>
        <div class="experience-entry" data-record="employment" data-automation-id="workExperience-1">
          <h4>Work Experience 1</h4>
          <input class="company" value="Northwind Labs" />
          <input class="title" value="Software Intern" />
        </div>
      </div>
      <div data-automation-id="educationSection">
        <h3>Education</h3>
        <div class="education-entry" data-record="education" data-automation-id="education-1">
          <h4>Education 1</h4>
          <input class="school" value="RGUKT Basar" />
          <input class="degree" value="B.Tech" />
        </div>
      </div>
      <div data-section="websites" data-automation-id="websiteSection">
        <h3>Websites</h3>
        <div class="website-entry" data-record="website" data-automation-id="website-1">
          <label>URL</label>
          <input class="website-url" type="url" value="https://portfolio.example/ada" />
        </div>
        <button type="button">Add</button>
      </div>
    `;
    expect(await portfolioWebsiteSatisfied(document)).toBe(true);
    const verified = await verifyExperienceReconciliation(document);
    expect(verified.ok).toBe(true);
    expect(document.querySelectorAll('.website-url')).toHaveLength(1);
  });
});
