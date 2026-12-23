const DEGREE_HINT =
  /bachelor|b\.?\s*tech|btech|b\.?\s*e\.?\b|beng|b\.?\s*eng|b\.?\s*s\.?\b|bsc|mba|m\.?\s*tech|master of|degree/i;

function norm(value: string): string {
  return (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function looksLikeDegree(value: string): boolean {
  return DEGREE_HINT.test(value || '');
}

export function degreeFamily(value: string): string {
  const text = norm(value);
  const compact = text.replace(/\./g, '');
  if (!text) {
    return '';
  }
  if (/\bb\.?\s*tech\b|\bbtech\b|bachelor of technology/.test(text) || /\bbtech\b|bachelor of technology/.test(compact)) {
    return 'btech';
  }
  if (/bachelor of engineering|\bbeng\b|\bb\.?\s*eng\b|\bb\.e\.?\b|(^|\s)be(\s|$)/.test(text) || /\bbeng\b|(^|\s)be(\s|$)/.test(compact)) {
    return 'be';
  }
  if (/bachelor of science|\bbsc\b|\bb\.?\s*sc\b|\bb\.s\.?\b|(^|\s)bs(\s|$)|\(bs\)/.test(text) || /\bbsc\b|(^|\s)bs(\s|$)/.test(compact)) {
    return 'bs';
  }
  if (/bachelor of arts|\bba\b|\bb\.a\.?\b/.test(text)) {
    return 'ba';
  }
  if (/bachelor of commerce|\bbcom\b|\bb\.com\b/.test(text)) {
    return 'bcom';
  }
  if (/\bmba\b|master of business/.test(text)) {
    return 'mba';
  }
  if (/\bm\.?\s*tech\b|\bmtech\b|master of technology/.test(text)) {
    return 'mtech';
  }
  if (/master of science|\bmsc\b|\bm\.s\.?\b/.test(text)) {
    return 'ms';
  }
  if (/bachelor'?s?( degree)?$|^bachelors?( degree)?$|^undergraduate( degree)?$/.test(text)) {
    return 'bachelor';
  }
  if (text.includes('bachelor') && !/(science|arts|commerce|technology|engineering)/.test(text)) {
    return 'bachelor';
  }
  return '';
}

function degreeRank(option: string, verifiedFamily: string): [number, number] | null {
  const family = degreeFamily(option);
  const label = norm(option);
  if (verifiedFamily === 'btech') {
    if (family === 'btech' && /\bb\.?\s*tech\b|\bbtech\b/.test(label)) {
      return [0, 0];
    }
    if (family === 'btech') {
      return [0, 1];
    }
    if (family === 'be') {
      return [1, 0];
    }
    if (family === 'bachelor') {
      return [2, 0];
    }
    return null;
  }
  if (verifiedFamily === 'be') {
    if (family === 'be') {
      return [0, 0];
    }
    if (family === 'btech') {
      return [1, 0];
    }
    if (family === 'bachelor') {
      return [2, 0];
    }
    return null;
  }
  if (verifiedFamily) {
    if (family === verifiedFamily) {
      return [0, 0];
    }
    if (['bs', 'ba', 'bcom'].includes(verifiedFamily) && family === 'bachelor') {
      return [1, 0];
    }
    return null;
  }
  return null;
}

export function matchDegreeOption(answer: string, options: string[]): string | null {
  const target = norm(answer);
  if (!target || options.length === 0) {
    return null;
  }
  const exact = options.find((option) => norm(option) === target);
  if (exact) {
    return exact;
  }
  const family = degreeFamily(answer);
  const ranked = options
    .map((option) => ({ option, rank: degreeRank(option, family) }))
    .filter((item): item is { option: string; rank: [number, number] } => item.rank !== null)
    .sort((left, right) => left.rank[0] - right.rank[0] || left.rank[1] - right.rank[1]);
  const best = ranked[0];
  if (best) {
    return best.option;
  }
  return null;
}

export function degreeMatches(option: string, desired: string): boolean {
  if (!looksLikeDegree(option) && !looksLikeDegree(desired)) {
    return false;
  }
  if (norm(option) === norm(desired)) {
    return true;
  }
  const matched = matchDegreeOption(desired, [option]);
  return Boolean(matched);
}
