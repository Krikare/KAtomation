import { backendJson } from '../shared/backend';
import { detectActiveStage } from './stageDetection';

interface ProfileEmployment {
  id?: string;
  company?: string;
  job_title?: string;
}

interface ProfileEducation {
  id?: string;
  institution?: string;
  degree?: string;
}

export interface ReconcileProfile {
  employment?: ProfileEmployment[];
  education?: ProfileEducation[];
  links?: {
    portfolio_url?: string;
    personal_website?: string;
    linkedin_url?: string;
    github_url?: string;
  };
}

export interface RecordReconcileResult {
  ok: boolean;
  reason: string;
  employmentCount: number;
  educationCount: number;
  websiteCount: number;
}

type RecordKind = 'employment' | 'education';

interface PortalRecord {
  element: Element;
  identity: string;
  empty: boolean;
}

const RECORD_WAIT_MS = 8000;
const pendingAdds: Record<RecordKind | 'website', number> = {
  employment: 0,
  education: 0,
  website: 0,
};
const automationCreated: Record<RecordKind | 'website', number> = {
  employment: 0,
  education: 0,
  website: 0,
};
let reconcileChain: Promise<unknown> = Promise.resolve();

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

function present(el: Element): boolean {
  if (!el.isConnected) {
    return false;
  }
  const page = el.closest('.page, [data-step], [data-automation-id="myExperiencePage"]');
  if (page && page !== el && !visible(page)) {
    return false;
  }
  return visible(el) || Boolean(el.querySelector('input, textarea, select, button'));
}

function outermost(nodes: Element[]): Element[] {
  const unique = Array.from(new Set(nodes));
  return unique.filter((node) => !unique.some((other) => other !== node && other.contains(node)));
}

function textOf(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function buttonText(button: Element): string {
  return (button.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function headingMatches(kind: RecordKind, text: string): boolean {
  if (kind === 'employment') {
    return /^(work experience|employment|employment history|professional experience)$/i.test(text);
  }
  return /^(education|education history|academic background)$/i.test(text);
}

function numberedHeading(kind: RecordKind, text: string): boolean {
  if (kind === 'employment') {
    return /^(work experience|employment|job)\s*\d+/i.test(text);
  }
  return /^education\s*\d+/i.test(text);
}

function sectionRootFromHeading(doc: Document, kind: RecordKind): Element | null {
  const headings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,[data-automation-id="formLabel"], [data-section-title]')).filter(
    (heading) => visible(heading) && headingMatches(kind, textOf(heading)),
  );
  for (const heading of headings) {
    let node: Element | null = heading.parentElement;
    for (let depth = 0; depth < 8 && node; depth += 1) {
      const otherKind = kind === 'employment' ? 'education' : 'employment';
      const containsOther = Array.from(node.querySelectorAll('h2,h3,h4,legend')).some(
        (item) => item !== heading && headingMatches(otherKind, textOf(item)),
      );
      const containsWebsites = Array.from(node.querySelectorAll('h2,h3,h4,legend')).some((item) =>
        /^(websites?|web addresses?)$/i.test(textOf(item)),
      );
      const add = Array.from(node.querySelectorAll('button')).some(
        (button) =>
          /^(add|add another)$/.test(buttonText(button)) ||
          /add (another )?(work experience|education|employment)/.test(buttonText(button)) ||
          /^(add|add another)$/i.test(button.getAttribute('data-automation-id') || ''),
      );
      if (!containsOther && !containsWebsites && add) {
        return node;
      }
      node = node.parentElement;
    }
  }
  return null;
}

function sectionRoot(doc: Document, kind: RecordKind): Element | null {
  const attributed =
    kind === 'employment'
      ? doc.querySelector('[data-automation-id="workExperienceSection"], [data-section="experience"]')
      : doc.querySelector('[data-automation-id="educationSection"], [data-section="education"]');
  if (attributed && visible(attributed)) {
    return attributed;
  }
  return sectionRootFromHeading(doc, kind);
}

function attributedRecords(doc: Document, kind: RecordKind): Element[] {
  const selector =
    kind === 'employment'
      ? '[data-automation-id^="workExperience-"], [data-automation-id*="workExperience-"], .experience-entry, [data-record="employment"]'
      : '[data-automation-id^="education-"], [data-automation-id*="education-"], .education-entry, [data-record="education"]';
  return outermost(Array.from(doc.querySelectorAll(selector)).filter((node) => present(node) && !/Section$/i.test(node.getAttribute('data-automation-id') || '')));
}

function headingRecords(doc: Document, kind: RecordKind): Element[] {
  const headings = Array.from(doc.querySelectorAll('h2,h3,h4,legend,[data-automation-id="panelSet-legend"], [data-automation-id="formLabel"]')).filter(
    (heading) => present(heading) && numberedHeading(kind, textOf(heading)),
  );
  const records: Element[] = [];
  for (const heading of headings) {
    let node: Element | null = heading.parentElement;
    for (let depth = 0; depth < 6 && node; depth += 1) {
      const numbered = Array.from(node.querySelectorAll('h2,h3,h4,legend')).filter((item) => numberedHeading(kind, textOf(item)));
      if (numbered.length === 1 && node.querySelector('input, textarea, select, button')) {
        records.push(node);
        break;
      }
      node = node.parentElement;
    }
  }
  return outermost(records);
}

function fieldClusterRecords(doc: Document, kind: RecordKind): Element[] {
  const root = sectionRoot(doc, kind) || doc.body;
  if (!root) {
    return [];
  }
  const anchors =
    kind === 'employment'
      ? Array.from(
          root.querySelectorAll(
            '[data-automation-id="jobTitle"], [data-automation-id="formField-jobTitle"], [data-automation-id="company"], input.company, input[id*="company" i], input[name*="company" i]',
          ),
        )
      : Array.from(
          root.querySelectorAll(
            '[data-automation-id="school"], [data-automation-id="formField-school"], [data-automation-id="degree"], input.school, select.degree, input[id*="school" i]',
          ),
        );
  const records: Element[] = [];
  for (const anchor of anchors.filter((node) => present(node))) {
    let node: Element | null = anchor.parentElement;
    let chosen: Element | null = null;
    for (let depth = 0; depth < 8 && node && node !== root; depth += 1) {
      const deleteButton = Array.from(node.querySelectorAll('button')).some((button) => /delete|remove/i.test(buttonText(button) + (button.getAttribute('data-automation-id') || '')));
      const heading = Array.from(node.querySelectorAll('h3,h4,legend')).some((item) => numberedHeading(kind, textOf(item)));
      if (deleteButton || heading || node.querySelectorAll('input, textarea, select').length >= 2) {
        chosen = node;
        if (deleteButton || heading) {
          break;
        }
      }
      node = node.parentElement;
    }
    if (chosen) {
      records.push(chosen);
    }
  }
  return outermost(records);
}

export function discoverExperienceRecords(doc: Document, kind: RecordKind): Element[] {
  const attributed = attributedRecords(doc, kind);
  if (attributed.length > 0) {
    return attributed;
  }
  const headed = headingRecords(doc, kind);
  if (headed.length > 0) {
    return headed;
  }
  return fieldClusterRecords(doc, kind);
}

function inputValue(root: Element, selectors: string): string {
  const el = root.querySelector(selectors) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  return (el?.value || '').trim();
}

function recordSnapshot(record: Element, kind: RecordKind): PortalRecord {
  if (kind === 'employment') {
    const company = inputValue(record, 'input.company, input[id*="company" i], input[name*="company" i], [data-automation-id="company"]');
    const title = inputValue(record, 'input.title, input[id*="title" i], input[id*="jobTitle" i], [data-automation-id="jobTitle"]');
    const identity = [company, title].filter(Boolean).join('|').toLowerCase();
    return { element: record, identity, empty: !company && !title };
  }
  const school = inputValue(record, 'input.school, input[id*="school" i], input[id*="institution" i], [data-automation-id="school"]');
  const degree = inputValue(record, 'select.degree, input.degree, [data-automation-id="degree"]');
  const identity = [school, degree].filter(Boolean).join('|').toLowerCase();
  return { element: record, identity, empty: !school && !degree };
}

function profileIdentity(kind: RecordKind, item: ProfileEmployment | ProfileEducation): string {
  if (kind === 'employment') {
    const employment = item as ProfileEmployment;
    return [employment.company || '', employment.job_title || ''].filter(Boolean).join('|').toLowerCase();
  }
  const education = item as ProfileEducation;
  return [education.institution || '', education.degree || ''].filter(Boolean).join('|').toLowerCase();
}

function identitiesMatch(portal: string, profile: string): boolean {
  if (!portal || !profile) {
    return false;
  }
  if (portal === profile) {
    return true;
  }
  const [leftA, leftB] = portal.split('|');
  const [rightA, rightB] = profile.split('|');
  return Boolean((leftA && rightA && (leftA.includes(rightA) || rightA.includes(leftA))) || (leftB && rightB && (leftB.includes(rightB) || rightB.includes(leftB))));
}

function matchRecords(records: PortalRecord[], profileIds: string[]): { matched: PortalRecord[]; unmatchedProfile: number; extras: PortalRecord[] } {
  const unused = [...records];
  const matched: PortalRecord[] = [];
  let unmatchedProfile = 0;
  for (const profileId of profileIds) {
    const exact = unused.findIndex((record) => identitiesMatch(record.identity, profileId));
    if (exact >= 0) {
      matched.push(unused.splice(exact, 1)[0]!);
      continue;
    }
    unmatchedProfile += 1;
  }
  const take = (record: PortalRecord) => {
    const index = unused.indexOf(record);
    if (index >= 0) {
      unused.splice(index, 1);
    }
    matched.push(record);
    unmatchedProfile -= 1;
  };
  const empty = unused.filter((record) => record.empty);
  while (unmatchedProfile > 0 && empty.length > 0) {
    take(empty.shift()!);
  }
  // Incorrect company, title, school, degree, or dates still occupy a real
  // container. Reuse those records instead of clicking Add.
  while (unmatchedProfile > 0 && unused.length > 0) {
    take(unused[0]!);
  }
  return { matched, unmatchedProfile, extras: unused };
}

export function findAddButton(doc: Document, kind: RecordKind): HTMLElement | null {
  const attributed =
    kind === 'employment'
      ? Array.from(doc.querySelectorAll('[data-automation-id*="workExperience"], [data-section="experience"]'))
      : Array.from(doc.querySelectorAll('[data-automation-id*="education"], [data-section="education"]'));
  const headingRoot = sectionRootFromHeading(doc, kind);
  const roots = outermost([...attributed.filter(visible), ...(headingRoot ? [headingRoot] : [])]);
  if (roots.length === 0) {
    return null;
  }
  const buttons = roots.flatMap((root) => Array.from(root.querySelectorAll('button'))).filter(visible);
  const preferred = buttons.find((button) => {
    const text = buttonText(button);
    const automation = (button.getAttribute('data-automation-id') || '').toLowerCase();
    if (kind === 'employment') {
      return /add (another )?(work experience|employment|job|role)/.test(text) || automation === 'add' || automation === 'add another';
    }
    return /add (another )?education/.test(text) || automation === 'add' || automation === 'add another';
  });
  if (preferred) {
    return preferred as HTMLElement;
  }
  return (buttons.find((button) => /^(add|add another)$/.test(buttonText(button))) as HTMLElement | undefined) || null;
}

export function pageLooksLikeExperience(doc: Document): boolean {
  const detected = detectActiveStage(doc);
  if (detected.kind === 'my_information' || detected.kind === 'application_questions' || detected.kind === 'voluntary_disclosures' || detected.kind === 'review') {
    return false;
  }
  if (detected.kind === 'my_experience') {
    return true;
  }
  const heading = detected.label.toLowerCase();
  if (/my information|contact information|application questions|voluntary|review/.test(heading)) {
    return false;
  }
  if (/my experience|work experience|employment history|^education$/.test(heading)) {
    return true;
  }
  return discoverExperienceRecords(doc, 'employment').length > 0 || discoverExperienceRecords(doc, 'education').length > 0;
}

function findDeleteButton(record: Element): HTMLElement | null {
  const buttons = Array.from(record.querySelectorAll('button, [role="button"]')).filter(visible);
  return (
    (buttons.find((button) => {
      const label = `${buttonText(button)} ${button.getAttribute('aria-label') || ''} ${button.getAttribute('data-automation-id') || ''}`;
      return /delete|remove|panel-set-delete-button/i.test(label);
    }) as HTMLElement | undefined) || null
  );
}

async function waitForRecordCount(doc: Document, kind: RecordKind, minimum: number): Promise<number> {
  const deadline = Date.now() + RECORD_WAIT_MS;
  let count = discoverExperienceRecords(doc, kind).length;
  while (Date.now() < deadline && count < minimum) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    count = discoverExperienceRecords(doc, kind).length;
  }
  return count;
}

async function withReconcileLock<T>(work: () => Promise<T>): Promise<T> {
  const run = reconcileChain.then(work, work);
  reconcileChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function cleanupDuplicates(
  doc: Document,
  kind: RecordKind,
  profileItems: Array<ProfileEmployment | ProfileEducation>,
): Promise<{ ok: boolean; reason: string }> {
  const profileIds = profileItems.map((item) => profileIdentity(kind, item));
  let records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
  let matching = matchRecords(records, profileIds);
  if (matching.extras.length === 0) {
    return { ok: true, reason: '' };
  }
  for (const extra of matching.extras) {
    const duplicateIdentity = Boolean(extra.identity) && matching.matched.some((record) => identitiesMatch(record.identity, extra.identity));
    const automationEmpty = extra.empty && matching.matched.length >= profileItems.length;
    if (!duplicateIdentity && !automationEmpty) {
      return {
        ok: false,
        reason: `Extra ${kind} records are present and cannot be identified as automation duplicates.`,
      };
    }
    const remove = findDeleteButton(extra.element);
    if (!remove) {
      return {
        ok: false,
        reason: `An extra ${kind} record looks like an automation duplicate, but no Delete control was found.`,
      };
    }
    const before = records.length;
    remove.click();
    const deadline = Date.now() + RECORD_WAIT_MS;
    while (Date.now() < deadline && discoverExperienceRecords(doc, kind).length >= before) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
    matching = matchRecords(records, profileIds);
  }
  if (discoverExperienceRecords(doc, kind).length > profileItems.length) {
    return { ok: false, reason: `Duplicate ${kind} records remain after cleanup.` };
  }
  return { ok: true, reason: '' };
}

async function reconcileKind(doc: Document, kind: RecordKind, profileItems: Array<ProfileEmployment | ProfileEducation>): Promise<{ ok: boolean; reason: string }> {
  const needed = profileItems.length;
  if (needed === 0) {
    return { ok: true, reason: '' };
  }
  if (pendingAdds[kind] > 0) {
    await waitForRecordCount(doc, kind, discoverExperienceRecords(doc, kind).length + pendingAdds[kind]);
    pendingAdds[kind] = 0;
  }
  let records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
  const profileIds = profileItems.map((item) => profileIdentity(kind, item));
  let matching = matchRecords(records, profileIds);
  let guard = 0;
  while (matching.unmatchedProfile > 0 && guard < needed + 1) {
    if (pendingAdds[kind] > 0) {
      await waitForRecordCount(doc, kind, records.length + 1);
      pendingAdds[kind] = 0;
      records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
      matching = matchRecords(records, profileIds);
      continue;
    }
    const add = findAddButton(doc, kind);
    if (!add) {
      return { ok: false, reason: `A verified ${kind} record is missing and no Add control was found.` };
    }
    const before = discoverExperienceRecords(doc, kind).length;
    pendingAdds[kind] += 1;
    automationCreated[kind] += 1;
    add.click();
    guard += 1;
    const after = await waitForRecordCount(doc, kind, before + 1);
    pendingAdds[kind] = Math.max(0, pendingAdds[kind] - Math.max(0, after - before));
    records = discoverExperienceRecords(doc, kind).map((record) => recordSnapshot(record, kind));
    matching = matchRecords(records, profileIds);
    if (after <= before) {
      return { ok: false, reason: `The new ${kind} record did not finish rendering.` };
    }
  }
  const cleanup = await cleanupDuplicates(doc, kind, profileItems);
  if (!cleanup.ok) {
    return cleanup;
  }
  const finalCount = discoverExperienceRecords(doc, kind).length;
  if (finalCount < needed) {
    return { ok: false, reason: `Expected ${needed} ${kind} record(s) and found ${finalCount}.` };
  }
  if (finalCount > needed) {
    return { ok: false, reason: `Found ${finalCount} ${kind} records for ${needed} verified profile record(s).` };
  }
  return { ok: true, reason: '' };
}

async function loadProfile(): Promise<ReconcileProfile | null> {
  try {
    return await backendJson<ReconcileProfile>('/v1/profile');
  } catch {
    return null;
  }
}

export async function reconcileExperienceRecords(doc: Document, profile: ReconcileProfile): Promise<RecordReconcileResult> {
  return withReconcileLock(async () => {
    if (!pageLooksLikeExperience(doc)) {
      return { ok: true, reason: '', employmentCount: 0, educationCount: 0, websiteCount: 0 };
    }
    const employment = (profile.employment || []).filter((item) => (item.company || item.job_title || '').trim());
    const education = (profile.education || []).filter((item) => (item.institution || item.degree || '').trim());
    const employmentResult = await reconcileKind(doc, 'employment', employment);
    if (!employmentResult.ok) {
      return {
        ok: false,
        reason: employmentResult.reason,
        employmentCount: discoverExperienceRecords(doc, 'employment').length,
        educationCount: discoverExperienceRecords(doc, 'education').length,
        websiteCount: websiteInputs(doc).length,
      };
    }
    const educationResult = await reconcileKind(doc, 'education', education);
    return {
      ok: educationResult.ok,
      reason: educationResult.reason,
      employmentCount: discoverExperienceRecords(doc, 'employment').length,
      educationCount: discoverExperienceRecords(doc, 'education').length,
      websiteCount: websiteInputs(doc).length,
    };
  });
}

export async function ensureMissingExperienceRecords(doc: Document): Promise<RecordReconcileResult> {
  if (!pageLooksLikeExperience(doc)) {
    return { ok: true, reason: '', employmentCount: 0, educationCount: 0, websiteCount: 0 };
  }
  const profile = await loadProfile();
  if (!profile) {
    return { ok: true, reason: '', employmentCount: 0, educationCount: 0, websiteCount: 0 };
  }
  return reconcileExperienceRecords(doc, profile);
}

function normalizeUrl(value: string): string {
  return (value || '').trim().replace(/\/+$/, '').toLowerCase();
}

function websiteSectionRoots(doc: Document): Element[] {
  const attributed = Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="website" i], [data-section="websites"], [data-record="website"], .website-entry, [data-automation-id*="socialNetwork" i]',
    ),
  ).filter(visible);
  const headings = Array.from(
    doc.querySelectorAll('h2,h3,h4,legend,[data-section-title],[data-automation-id="formLabel"], span, div'),
  ).filter((heading) => /^(websites?|web addresses?|online presence)$/i.test(textOf(heading)));
  const fromHeadings: Element[] = [];
  for (const heading of headings) {
    let node: Element | null = heading.parentElement;
    for (let depth = 0; depth < 8 && node; depth += 1) {
      const hasExperience = Boolean(
        node.querySelector('[data-automation-id*="workExperience"], [data-automation-id*="education"], .experience-entry, .education-entry'),
      );
      const add = Array.from(node.querySelectorAll('button')).some((button) =>
        /^(add|add another|add website)$/i.test((button.textContent || '').replace(/\s+/g, ' ').trim()),
      );
      if (!hasExperience && (add || node.querySelector('input'))) {
        fromHeadings.push(node);
        break;
      }
      node = node.parentElement;
    }
  }
  return outermost([...new Set([...attributed, ...fromHeadings])]);
}

function websiteInputs(doc: Document): HTMLInputElement[] {
  const inputs = websiteSectionRoots(doc).flatMap((root) =>
    Array.from(root.querySelectorAll('input')).filter((input) => {
      if (!visible(input) || input.type === 'hidden' || input.type === 'file' || input.type === 'checkbox' || input.type === 'radio') {
        return false;
      }
      const label = `${input.getAttribute('aria-label') || ''} ${input.getAttribute('name') || ''} ${input.id || ''} ${input.placeholder || ''} ${
        input.closest('label')?.textContent || ''
      } ${input.closest('[data-automation-id^="formField-"]')?.textContent || ''}`;
      if (/linkedin|github|twitter|facebook|instagram/i.test(label)) {
        return false;
      }
      return (
        input.type === 'url' ||
        input.type === 'text' ||
        /url|website|web address|portfolio|http/i.test(label) ||
        input.classList.contains('website-url')
      );
    }),
  ) as HTMLInputElement[];
  return Array.from(new Set(inputs));
}

function findWebsiteAddButton(roots: Element[]): HTMLElement | null {
  const buttons = roots.flatMap((root) => Array.from(root.querySelectorAll('button')));
  const preferred = buttons.find((button) =>
    /add (another )?(website|url|web address)/i.test((button.textContent || '').replace(/\s+/g, ' ').trim()),
  );
  if (preferred) {
    return preferred as HTMLElement;
  }
  return (
    (buttons.find((button) => /^(add|add another)$/i.test((button.textContent || '').replace(/\s+/g, ' ').trim())) as
      | HTMLElement
      | undefined) || null
  );
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.dispatchEvent(new Event('blur', { bubbles: true }));
}

async function reconcileWebsite(doc: Document, portfolio: string): Promise<void> {
  const inputs = websiteInputs(doc);
  const matches = inputs.filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
  if (matches.length > 1) {
    for (const extra of matches.slice(1)) {
      setInputValue(extra, '');
    }
  }
  if (websiteInputs(doc).some((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)))) {
    return;
  }
  let empty = websiteInputs(doc).find((input) => !input.value.trim());
  if (!empty) {
    if (pendingAdds.website > 0) {
      const deadline = Date.now() + RECORD_WAIT_MS;
      while (Date.now() < deadline && websiteInputs(doc).length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      pendingAdds.website = 0;
      empty = websiteInputs(doc).find((input) => !input.value.trim());
    }
  }
  if (!empty) {
    const add = findWebsiteAddButton(websiteSectionRoots(doc));
    if (!add) {
      return;
    }
    pendingAdds.website += 1;
    automationCreated.website += 1;
    add.click();
    const deadline = Date.now() + RECORD_WAIT_MS;
    while (Date.now() < deadline && websiteInputs(doc).length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    pendingAdds.website = 0;
    empty = websiteInputs(doc).find((input) => !input.value.trim());
  }
  if (!empty) {
    return;
  }
  setInputValue(empty, portfolio);
  await new Promise((resolve) => setTimeout(resolve, 80));
}

export async function ensurePortfolioWebsite(doc: Document): Promise<void> {
  if (!pageLooksLikeExperience(doc)) {
    return;
  }
  const profile = await loadProfile();
  if (!profile) {
    return;
  }
  const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || '').trim();
  if (!portfolio) {
    return;
  }
  if (websiteSectionRoots(doc).length === 0) {
    return;
  }
  await withReconcileLock(() => reconcileWebsite(doc, portfolio));
}

export async function portfolioWebsiteSatisfied(doc: Document): Promise<boolean> {
  if (!pageLooksLikeExperience(doc)) {
    return true;
  }
  if (websiteSectionRoots(doc).length === 0) {
    return true;
  }
  const profile = await loadProfile();
  if (!profile) {
    return true;
  }
  const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || '').trim();
  if (!portfolio) {
    return true;
  }
  const matches = websiteInputs(doc).filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
  return matches.length === 1;
}

export async function verifyExperienceReconciliation(doc: Document): Promise<RecordReconcileResult> {
  if (!pageLooksLikeExperience(doc)) {
    return { ok: true, reason: '', employmentCount: 0, educationCount: 0, websiteCount: 0 };
  }
  const profile = await loadProfile();
  if (!profile) {
    return { ok: true, reason: '', employmentCount: 0, educationCount: 0, websiteCount: 0 };
  }
  const result = await reconcileExperienceRecords(doc, profile);
  if (!result.ok) {
    return result;
  }
  const employmentNeeded = (profile.employment || []).filter((item) => (item.company || item.job_title || '').trim()).length;
  const educationNeeded = (profile.education || []).filter((item) => (item.institution || item.degree || '').trim()).length;
  if (result.employmentCount !== employmentNeeded || result.educationCount !== educationNeeded) {
    return {
      ...result,
      ok: false,
      reason: `My Experience still has ${result.employmentCount} employment and ${result.educationCount} education records; verified profile requires ${employmentNeeded} and ${educationNeeded}.`,
    };
  }
  const portfolio = (profile.links?.portfolio_url || profile.links?.personal_website || '').trim();
  if (portfolio && websiteSectionRoots(doc).length > 0) {
    const matches = websiteInputs(doc).filter((input) => normalizeUrl(input.value).includes(normalizeUrl(portfolio)));
    if (matches.length !== 1) {
      return { ...result, ok: false, reason: 'The portfolio website is missing or duplicated.' };
    }
  }
  return result;
}

export function resetExperienceReconcileState(): void {
  pendingAdds.employment = 0;
  pendingAdds.education = 0;
  pendingAdds.website = 0;
  automationCreated.employment = 0;
  automationCreated.education = 0;
  automationCreated.website = 0;
}
