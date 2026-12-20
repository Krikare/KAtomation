"""Deterministic open-ended answer construction from verified facts only."""

from __future__ import annotations

from app.knowledge.job_analysis import JobAnalysis, rank_texts
from app.profile.models import UserProfile
from app.reasoning.reconcile import preferred_role_description
from app.resume.models import ParsedResume


def _join(items: list[str], limit: int = 6) -> str:
    cleaned = [item.strip() for item in items if item and item.strip()]
    return ", ".join(cleaned[:limit])


def _best_project(profile: UserProfile, resume: ParsedResume | None, job: JobAnalysis | None) -> str:
    candidates: list[str] = []
    for project in profile.projects:
        candidates.append(f"{project.name}: {project.description}".strip(": "))
    if resume:
        for project in resume.projects:
            candidates.append(f"{project.name}: {project.description}".strip(": "))
    if not candidates:
        return ""
    query = " ".join((job.keywords if job else []) + (job.required_skills if job else []))
    if query.strip():
        ranked = rank_texts(query, candidates)
        return candidates[ranked[0][0]] if ranked else candidates[0]
    return candidates[0]


def _best_experience(profile: UserProfile, resume: ParsedResume | None, job: JobAnalysis | None) -> str:
    chunks: list[str] = []
    for item in profile.employment:
        description = preferred_role_description(item) or item.responsibilities
        chunks.append(f"{item.job_title} at {item.company}. {description}".strip())
    if resume:
        for item in resume.employment:
            chunks.append(f"{item.job_title} at {item.company}. {item.responsibilities}".strip())
    if not chunks:
        return ""
    query = " ".join((job.keywords if job else []) + ([job.job_title] if job else []))
    if query.strip():
        ranked = rank_texts(query, chunks)
        return chunks[ranked[0][0]] if ranked else chunks[0]
    return chunks[0]


def build_open_ended(
    category: str,
    profile: UserProfile,
    resume: ParsedResume | None,
    job: JobAnalysis | None,
) -> str | None:
    name = " ".join(
        part for part in [profile.personal.first_name, profile.personal.last_name] if part
    ).strip()
    skills = profile.skills or profile.programming_languages or (resume.skills if resume else [])
    title = ""
    company = ""
    if profile.employment:
        current = next((item for item in profile.employment if item.currently_working), profile.employment[0])
        title = current.job_title
        company = current.company
    job_title = job.job_title if job else ""
    job_company = job.company_name if job else ""

    if category == "professional_summary":
        if profile.open_ended.professional_summary:
            return profile.open_ended.professional_summary
        if resume and resume.professional_summary:
            return resume.professional_summary
        bits = [bit for bit in [name, title, company, _join(skills)] if bit]
        return ". ".join(bits) + "." if bits else None

    if category == "career_goals":
        return profile.open_ended.career_goals or None

    if category == "why_this_company":
        notes = profile.open_ended.why_this_company_notes or profile.open_ended.motivations
        if not notes:
            return None
        if job_company:
            return f"{notes} I am interested in {job_company} because of the work described for this opening."
        return notes

    if category == "why_this_role":
        notes = profile.open_ended.why_this_role_notes or profile.open_ended.motivations
        if not notes:
            return None
        skill_text = _join(skills)
        role = job_title or "this role"
        extra = f" My verified skills include {skill_text}." if skill_text else ""
        return f"{notes} I am applying for {role}.{extra}".strip()

    if category == "why_should_we_hire_you":
        experience = _best_experience(profile, resume, job)
        skill_text = _join(skills)
        if not experience and not skill_text:
            return None
        parts = []
        if title:
            parts.append(f"I currently work as {title}" + (f" at {company}" if company else "") + ".")
        if experience:
            parts.append(experience)
        if skill_text:
            parts.append(f"Verified skills include {skill_text}.")
        return " ".join(parts)

    if category == "relevant_project_description":
        return _best_project(profile, resume, job) or None

    if category == "relevant_experience_description":
        return _best_experience(profile, resume, job) or None

    if category == "cover_letter":
        if profile.open_ended.cover_letter_template_notes:
            base = profile.open_ended.cover_letter_template_notes
        else:
            summary = build_open_ended("professional_summary", profile, resume, job)
            why_role = build_open_ended("why_this_role", profile, resume, job)
            if not summary:
                return None
            base = summary
            if why_role:
                base = f"{base} {why_role}"
        greeting = f"Dear Hiring Team{(' at ' + job_company) if job_company else ''},"
        return f"{greeting}\n\n{base}\n\nSincerely,\n{name or 'Applicant'}"

    if category in {"additional_information", "linkedin_easy_apply_note"}:
        return profile.open_ended.professional_summary or None

    if category == "employment_responsibilities":
        return _best_experience(profile, resume, job) or None

    return None
