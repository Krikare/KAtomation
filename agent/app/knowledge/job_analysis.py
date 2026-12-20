"""Deterministic job-description analysis."""

from __future__ import annotations

import re
from collections import Counter

from pydantic import BaseModel, Field
from sklearn.feature_extraction.text import TfidfVectorizer

from app.knowledge.skills import SKILL_DICTIONARY

EMAIL_RE = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)
YEARS_RE = re.compile(r"(\d+)\+?\s*(?:\+|plus)?\s*(?:years?|yrs?)", re.I)
REF_RE = re.compile(r"(?:job\s*(?:id|ref|reference)|req(?:uisition)?(?:\s*id)?)\s*[:#]?\s*([A-Z0-9-]{3,})", re.I)


class JobAnalysis(BaseModel):
    company_name: str = ""
    job_title: str = ""
    job_reference_id: str = ""
    location: str = ""
    required_experience: str = ""
    education: str = ""
    required_skills: list[str] = Field(default_factory=list)
    responsibilities: list[str] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    raw_text: str = ""


def _extract_skills(text: str) -> list[str]:
    lowered = text.lower()
    found = [skill for skill in SKILL_DICTIONARY if skill in lowered]
    return sorted(set(found))


def _keywords(text: str, limit: int = 12) -> list[str]:
    if not text.strip():
        return []
    vectorizer = TfidfVectorizer(stop_words="english", ngram_range=(1, 2), max_features=40)
    try:
        matrix = vectorizer.fit_transform([text])
    except ValueError:
        return []
    scores = matrix.toarray()[0]
    names = vectorizer.get_feature_names_out()
    ranked = sorted(zip(names, scores, strict=False), key=lambda item: item[1], reverse=True)
    return [name for name, score in ranked[:limit] if score > 0]


def analyze_job_description(
    text: str,
    *,
    company_name: str = "",
    job_title: str = "",
    job_reference_id: str = "",
    location: str = "",
) -> JobAnalysis:
    cleaned = text or ""
    years = YEARS_RE.search(cleaned)
    ref = job_reference_id or (REF_RE.search(cleaned).group(1) if REF_RE.search(cleaned) else "")
    responsibilities = []
    for line in cleaned.splitlines():
        stripped = line.strip(" •-\t")
        if len(stripped) > 40 and any(
            token in stripped.lower()
            for token in ("develop", "design", "build", "lead", "own", "implement", "collaborate")
        ):
            responsibilities.append(stripped)
        if len(responsibilities) >= 8:
            break
    education = ""
    for token in ("bachelor", "master", "phd", "b.tech", "b.e", "m.s", "degree"):
        if token in cleaned.lower():
            education = token
            break
    loc = location
    if not loc:
        loc_match = re.search(r"(?:location|based in)\s*[:\-]\s*([^\n]+)", cleaned, re.I)
        if loc_match:
            loc = loc_match.group(1).strip()
    return JobAnalysis(
        company_name=company_name,
        job_title=job_title,
        job_reference_id=ref,
        location=loc,
        required_experience=years.group(0) if years else "",
        education=education,
        required_skills=_extract_skills(cleaned),
        responsibilities=responsibilities,
        keywords=_keywords(cleaned),
        raw_text=cleaned[:20000],
    )


def rank_texts(query: str, candidates: list[str]) -> list[tuple[int, float]]:
    if not candidates:
        return []
    corpus = [query] + candidates
    vectorizer = TfidfVectorizer(stop_words="english")
    try:
        matrix = vectorizer.fit_transform(corpus)
    except ValueError:
        return [(i, 0.0) for i in range(len(candidates))]
    query_vec = matrix[0]
    scores = (matrix[1:] @ query_vec.T).toarray().ravel()
    ranked = sorted(enumerate(scores), key=lambda item: item[1], reverse=True)
    return [(idx, float(score)) for idx, score in ranked]
