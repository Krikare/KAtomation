import { backendJson } from '../shared/backend';
import { sessionConsentAuthorized } from './consent';
import { detectActiveStage, isFinalReviewPage } from './stageDetection';

export interface ReviewPair {
  label: string;
  value: string;
  section: string;
}

export interface ReviewMismatch {
  label: string;
  displayed: string;
  expected: string;
  section: string;
  reason: string;
}

interface AuditProfile {
  personal?: {
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    city?: string;
    state?: string;
    country?: string;
    address?: string;
  };
  employment?: Array<{
    company?: string;
    job_title?: string;
    location?: string;
    start_date?: string;
    end_date?: string;
    currently_working?: boolean;
    preferred_description?: string;
    responsibilities?: string;
    resume_description?: string;
  }>;
  education?: Array<{
    institution?: string;
    degree?: string;
    specialization?: string;
    cgpa?: string;
    graduation_year?: string;
    start_date?: string;
    end_date?: string;
  }>;
  links?: {
    linkedin_url?: string;
    github_url?: string;
    portfolio_url?: string;
    personal_website?: string;
  };
  application?: {
    preferred_job_source?: string;
    previously_worked_for_employer?: string;
    employee_referral?: string;
  };
  screening?: {
    non_compete?: string;
    work_authorization_by_country?: Record<string, string>;
    sponsorship_by_country?: Record<string, string>;
    relatives_by_employer?: Record<string, string>;
  };
  policy_consents?: Array<{
    employer?: string;
    policy_version?: string;
    consent_type?: string;
    authorized?: boolean;
    confirmed_read?: boolean;
  }>;
}

function textOf(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function norm(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function visible(el: Element): boolean {
  let current: Element | null = el;
  while (current) {
    const html = current as HTMLElement;
    if (html.hidden || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = typeof window !== 'undefined' ? window.getComputedStyle(html) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) {
      return false;
    }
    current = current.parentElement;
  }
  return true;
}

function currentSection(doc: Document): string {
  return detectActiveStage(doc).label;
}

function fullReviewAudit(doc: Document): boolean {
  return Boolean(doc.querySelector('[data-review-audit="full"]')) || (isFinalReviewPage(doc) && scanReviewPairs(doc).length > 0);
}

export function scanReviewPairs(doc: Document): ReviewPair[] {
  const pairs: ReviewPair[] = [];
  const seen = new Set<string>();
  const add = (label: string, value: string, section: string) => {
    const cleanLabel = label.replace(/\s+/g, ' ').trim();
    const cleanValue = value.replace(/\s+/g, ' ').trim();
    if (!cleanLabel || !cleanValue) {
      return;
    }
    const key = `${cleanLabel.toLowerCase()}::${cleanValue.toLowerCase()}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    pairs.push({ label: cleanLabel, value: cleanValue, section });
  };

  for (const row of Array.from(doc.querySelectorAll('[data-review-label], .review-row, [data-automation-id="formField"], dt')).filter(visible)) {
    const section =
      textOf(row.closest('[data-review-section], section, [data-automation-id*="review"]')?.querySelector('h2, h3, legend')) ||
      currentSection(doc);
    if (row.tagName.toLowerCase() === 'dt') {
      add(textOf(row), textOf(row.nextElementSibling), section);
      continue;
    }
    const label =
      row.getAttribute('data-review-label') ||
      textOf(row.querySelector('.review-label, [data-automation-id="formLabel"], label, dt'));
    const value =
      row.getAttribute('data-review-value') ||
      textOf(row.querySelector('.review-value, [data-automation-id="text"], dd, .value')) ||
      textOf(row).replace(label, '').trim();
    add(label, value, section);
  }

  for (const label of Array.from(doc.querySelectorAll('[data-automation-id="formLabel"], .review-label')).filter(visible)) {
    const valueNode =
      label.parentElement?.querySelector('.review-value, [data-automation-id="text"], dd') || label.nextElementSibling;
    add(textOf(label), textOf(valueNode), currentSection(doc));
  }
  return pairs;
}

function findPair(pairs: ReviewPair[], patterns: RegExp[]): ReviewPair | undefined {
  return pairs.find((pair) => patterns.some((pattern) => pattern.test(pair.label)));
}

function includesValue(displayed: string, expected: string): boolean {
  const left = norm(displayed);
  const right = norm(expected);
  return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)));
}

function monthYearTokens(value: string): string[] {
  const text = norm(value);
  const tokens = [text];
  const iso = text.match(/(\d{4})-(\d{2})/);
  if (iso) {
    tokens.push(`${iso[2]}/${iso[1]}`, `${iso[1]}-${iso[2]}`);
  }
  const slash = text.match(/(\d{1,2})\/(\d{4})/);
  if (slash?.[1] && slash[2]) {
    tokens.push(`${slash[1].padStart(2, '0')}/${slash[2]}`);
  }
  return tokens;
}

function datesMatch(displayed: string, expected: string): boolean {
  const left = monthYearTokens(displayed);
  const right = monthYearTokens(expected);
  return left.some((item) => right.includes(item) || displayed.toLowerCase().includes(item));
}

function sourceLooksCorrect(displayed: string, expected: string): boolean {
  const value = norm(displayed);
  if (/career fair|job fair/.test(value)) {
    return false;
  }
  if (!expected) {
    return /career page|careers site|careers website|company website/.test(value);
  }
  return includesValue(displayed, expected) || /career page|careers site|careers website|company careers site/.test(value);
}

export async function auditReviewPage(
  doc: Document,
): Promise<{ pairs: ReviewPair[]; mismatches: ReviewMismatch[]; consentAuthorized: boolean }> {
  const pairs = scanReviewPairs(doc);
  const mismatches: ReviewMismatch[] = [];
  let profile: AuditProfile = {};
  try {
    profile = await backendJson<AuditProfile>('/v1/profile');
  } catch {
    return {
      pairs,
      mismatches: [
        {
          label: 'Profile',
          displayed: '',
          expected: '',
          section: 'Review',
          reason: 'Verified profile could not be loaded for the review audit.',
        },
      ],
      consentAuthorized: false,
    };
  }

  const expect = (label: string, patterns: RegExp[], expected: string, section: string, compare?: (displayed: string, expected: string) => boolean) => {
    if (!expected) {
      return;
    }
    const pair = findPair(pairs, patterns);
    if (!pair) {
      if (fullReviewAudit(doc)) {
        mismatches.push({
          label,
          displayed: '',
          expected,
          section,
          reason: `${label} was not displayed on the Review page.`,
        });
      }
      return;
    }
    const ok = compare ? compare(pair.value, expected) : includesValue(pair.value, expected);
    if (!ok) {
      mismatches.push({
        label,
        displayed: pair.value,
        expected,
        section,
        reason: `${label} shows "${pair.value}" instead of the verified value.`,
      });
    }
  };

  expect('Legal given name', [/given name|first name|legal first/i], profile.personal?.first_name || '', 'My Information');
  expect('Legal family name', [/family name|last name|surname/i], profile.personal?.last_name || '', 'My Information');
  expect('Email', [/^email/i], profile.personal?.email || '', 'My Information');
  expect('Phone', [/phone|mobile/i], (profile.personal?.phone || '').replace(/\D/g, '').slice(-10), 'My Information', (displayed, expected) =>
    displayed.replace(/\D/g, '').includes(expected),
  );
  expect('Residential city', [/^city$|city of residence/i], profile.personal?.city || '', 'My Information');
  expect('Previous employment', [/previously (worked|employed)|former employee/i], profile.application?.previously_worked_for_employer || '', 'My Information');
  expect(
    'Application source',
    [/how did you hear|application source|source/i],
    profile.application?.preferred_job_source || 'Company Careers Site',
    'My Information',
    sourceLooksCorrect,
  );

  const job = profile.employment?.[0];
  if (job) {
    expect('Employment location', [/location|internship location|job location/i], job.location || '', 'My Experience');
    expect('Employment start', [/^(from|start)/i], job.start_date || '', 'My Experience', datesMatch);
    expect('Employment end', [/^(to|end)/i], job.end_date || '', 'My Experience', datesMatch);
    expect(
      'Currently employed there',
      [/currently work|currently employed/i],
      job.currently_working ? 'yes' : 'no',
      'My Experience',
    );
    const description = job.preferred_description || job.responsibilities || job.resume_description || '';
    expect('Preferred role description', [/role description|responsibilities|job description/i], description, 'My Experience');
    expect('Employer', [/company|employer/i], job.company || '', 'My Experience');
  }

  const education = profile.education?.[0];
  if (education) {
    expect('Education', [/school|university|institution/i], education.institution || '', 'My Experience');
    expect('Degree', [/^degree/i], education.degree || '', 'My Experience', (displayed, expected) => {
      const left = norm(displayed);
      const right = norm(expected);
      return left.includes(right) || /b\.?\s*tech|bachelor of technology/.test(left);
    });
    expect('CGPA', [/cgpa|gpa/i], education.cgpa || '', 'My Experience');
    expect('Graduation', [/graduation year|year of graduation|graduation date/i], education.graduation_year || education.end_date || '', 'My Experience');
  }

  expect('Portfolio', [/portfolio|website|url/i], profile.links?.portfolio_url || profile.links?.personal_website || '', 'My Experience');
  expect('LinkedIn', [/linkedin/i], profile.links?.linkedin_url || '', 'My Experience');

  const resumePair = findPair(pairs, [/resume|cv|curriculum/i]);
  const body = textOf(doc.body);
  if (fullReviewAudit(doc) && !resumePair && !/\.(pdf|docx?)\b/i.test(body)) {
    mismatches.push({
      label: 'Uploaded CV',
      displayed: '',
      expected: 'uploaded resume',
      section: 'My Experience',
      reason: 'Uploaded CV was not visible on the Review page.',
    });
  }

  expect('Non-compete', [/non-compete|non-solicitation/i], profile.screening?.non_compete || '', 'Application Questions');
  const indiaAuth = profile.screening?.work_authorization_by_country?.India || profile.screening?.work_authorization_by_country?.india || '';
  const indiaSponsor = profile.screening?.sponsorship_by_country?.India || profile.screening?.sponsorship_by_country?.india || '';
  expect('Work authorization', [/eligible to work|authorized to work/i], indiaAuth, 'Application Questions');
  expect('Visa sponsorship', [/sponsorship/i], indiaSponsor, 'Application Questions');
  const relatives = Object.values(profile.screening?.relatives_by_employer || {})[0] || '';
  expect('Relatives', [/relative|partner/i], relatives, 'Application Questions');

  const privacy = findPair(pairs, [/privacy/i]);
  const terms = findPair(pairs, [/terms/i]);
  if (fullReviewAudit(doc) && privacy && /^(no|false|unchecked)$/i.test(privacy.value.trim())) {
    mismatches.push({
      label: 'Privacy consent',
      displayed: privacy.value,
      expected: 'authorized consent',
      section: 'Voluntary Disclosures',
      reason: 'Required privacy consent is not authorized on the Review page.',
    });
  }
  if (fullReviewAudit(doc) && terms && /^(no|false|unchecked)$/i.test(terms.value.trim())) {
    mismatches.push({
      label: 'Terms and conditions',
      displayed: terms.value,
      expected: 'authorized consent',
      section: 'Voluntary Disclosures',
      reason: 'Required terms consent is not authorized on the Review page.',
    });
  }

  const consents = profile.policy_consents || [];
  const privacyAuthorized =
    consents.some((item) => item.consent_type === 'privacy' && item.authorized && item.confirmed_read) ||
    sessionConsentAuthorized('privacy');
  const termsAuthorized =
    consents.some((item) => item.consent_type === 'terms' && item.authorized && item.confirmed_read) ||
    sessionConsentAuthorized('terms');
  const privacyNeeded = Boolean(privacy) || sessionConsentAuthorized('privacy');
  const termsNeeded = Boolean(terms) || sessionConsentAuthorized('terms');
  const consentRequired = privacyNeeded || termsNeeded || fullReviewAudit(doc);
  const consentAuthorized =
    (!privacyNeeded || privacyAuthorized) &&
    (!termsNeeded || termsAuthorized) &&
    (privacyNeeded || termsNeeded || privacyAuthorized || termsAuthorized || !fullReviewAudit(doc));
  if (consentRequired && !consentAuthorized) {
    mismatches.push({
      label: 'Required consent',
      displayed: '',
      expected: 'authorized consent',
      section: 'Voluntary Disclosures',
      reason: 'Required privacy or terms consent has not been explicitly authorized.',
    });
  }

  return { pairs, mismatches, consentAuthorized };
}

export function reviewPageReady(doc: Document): boolean {
  return isFinalReviewPage(doc);
}
