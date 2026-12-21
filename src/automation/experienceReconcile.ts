import { backendJson } from '../shared/backend';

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

interface BackendProfile {
  employment?: ProfileEmployment[];
  education?: ProfileEducation[];
}

function visible(el: Element): boolean {
  const html = el as HTMLElement;
  return !html.hidden && html.style.display !== 'none';
}

function outermost(nodes: Element[]): Element[] {
  return nodes.filter((node) => !nodes.some((other) => other !== node && other.contains(node)));
}

function sectionCount(doc: Document, kind: 'employment' | 'education'): number {
  const selector =
    kind === 'employment'
      ? '[data-automation-id*="workExperience-"], .experience-entry, [data-record="employment"]'
      : '[data-automation-id*="education-"], .education-entry, [data-record="education"]';
  return outermost(Array.from(doc.querySelectorAll(selector)).filter(visible)).length;
}

function findAddButton(doc: Document, kind: 'employment' | 'education'): HTMLElement | null {
  const roots =
    kind === 'employment'
      ? Array.from(doc.querySelectorAll('[data-automation-id*="workExperience"], [data-section="experience"]'))
      : Array.from(doc.querySelectorAll('[data-automation-id*="education"], [data-section="education"]'));
  if (roots.length === 0) {
    return null;
  }
  const scopedRoots = roots;
  const buttons = scopedRoots.flatMap((root) => Array.from(root.querySelectorAll('button')));
  const preferred = buttons.find((button) => {
    const text = (button.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (kind === 'employment') {
      return /add (another )?(work experience|employment|job|role)/.test(text);
    }
    return /add (another )?education/.test(text);
  });
  if (preferred) {
    return preferred as HTMLElement;
  }
  return (
    (buttons.find((button) => {
      const text = (button.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      return /^(add|add another)$/.test(text);
    }) as HTMLElement | undefined) || null
  );
}

function pageLooksLikeExperience(doc: Document): boolean {
  const heading = (
    doc.querySelector('[data-automation-id="progressBarActiveStep"], [aria-current="step"], h2, h1')?.textContent || ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (/my information|contact information|application questions|voluntary|review/.test(heading)) {
    return false;
  }
  if (/my experience|work experience|employment history|^education$/.test(heading)) {
    return true;
  }
  const nodes = Array.from(
    doc.querySelectorAll(
      '[data-automation-id*="workExperience-"], [data-automation-id*="education-"], .experience-entry, .education-entry, [data-record="employment"], [data-record="education"]',
    ),
  ).filter(visible);
  return nodes.length > 0;
}

export async function ensureMissingExperienceRecords(doc: Document): Promise<void> {
  if (!pageLooksLikeExperience(doc)) {
    return;
  }
  let profile: BackendProfile;
  try {
    profile = await backendJson<BackendProfile>('/v1/profile');
  } catch {
    return;
  }
  const employment = (profile.employment || []).filter((item) => (item.company || item.job_title || '').trim());
  const education = (profile.education || []).filter((item) => (item.institution || item.degree || '').trim());

  const addMissing = async (kind: 'employment' | 'education', needed: number) => {
    let guard = 0;
    while (sectionCount(doc, kind) < needed && guard < needed + 1) {
      const add = findAddButton(doc, kind);
      if (!add) {
        return;
      }
      add.click();
      guard += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  if (employment.length > 0) {
    await addMissing('employment', employment.length);
  }
  if (education.length > 0) {
    await addMissing('education', education.length);
  }
}
