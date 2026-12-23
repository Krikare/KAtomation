"""Reconcile portal-populated values against verified profile records."""

from __future__ import annotations

import re
from typing import Any

from rapidfuzz import fuzz

from app.profile.models import EducationRecord, EmploymentRecord, UserProfile
from app.reasoning.options import degrees_equivalent

IDENTITY_CATEGORIES = {
    "first_name",
    "middle_name",
    "last_name",
    "preferred_name",
    "full_name",
    "email",
    "phone_number",
    "address",
    "address_line_2",
    "city",
    "state",
    "postal_code",
    "country",
}

EMPLOYMENT_CATEGORIES = {
    "current_company",
    "current_job_title",
    "previous_company",
    "previous_job_title",
    "employment_type",
    "employment_start_date",
    "employment_end_date",
    "employment_responsibilities",
    "current_location",
    "employment_location",
}

EDUCATION_CATEGORIES = {
    "university",
    "college",
    "degree",
    "specialization",
    "education_start_date",
    "education_end_date",
    "graduation_year",
    "graduation_status",
    "grade",
    "cgpa",
    "education_location",
}


def _norm(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip())


def _digits(value: str) -> str:
    return "".join(ch for ch in (value or "") if ch.isdigit())


def values_equivalent(category: str, existing: str, verified: str) -> bool:
    left = _norm(existing)
    right = _norm(verified)
    if not left or not right:
        return False
    if category == "email":
        return left.lower() == right.lower()
    if category == "phone_number":
        left_digits = _digits(left)
        right_digits = _digits(right)
        return bool(left_digits and right_digits) and (
            left_digits == right_digits or left_digits.endswith(right_digits) or right_digits.endswith(left_digits)
        )
    if category in {"first_name", "middle_name", "last_name", "preferred_name", "full_name"}:
        return left == right
    if category in {"employment_responsibilities"}:
        return left == right
    return left.lower() == right.lower()


def preferred_role_description(record: EmploymentRecord) -> str:
    return (
        (record.preferred_description or "").strip()
        or (record.responsibilities or "").strip()
        or (record.resume_description or "").strip()
    )


def _token_score(left: str, right: str) -> int:
    if not left or not right:
        return 0
    return int(fuzz.token_set_ratio(left.lower(), right.lower()))


def match_employment_record(
    profile: UserProfile,
    *,
    company: str = "",
    title: str = "",
    start_date: str = "",
    end_date: str = "",
    employment_type: str = "",
    used_ids: set[str] | None = None,
) -> EmploymentRecord | None:
    used_ids = used_ids or set()
    candidates = [record for record in profile.employment if not record.id or record.id not in used_ids]
    if not candidates:
        return None
    scored: list[tuple[int, EmploymentRecord]] = []
    for record in candidates:
        company_score = _token_score(company, record.company) if company else 0
        title_score = _token_score(title, record.job_title) if title else 0
        if company and company_score < 70:
            continue
        if title and title_score < 70:
            continue
        score = company_score + title_score
        if start_date and record.start_date and start_date[:4] == record.start_date[:4]:
            score += 20
        if end_date and (record.end_date or ("present" if record.currently_working else "")):
            record_end = "present" if record.currently_working else record.end_date
            if end_date[:4] == (record_end or "")[:4] or end_date.lower() == (record_end or "").lower():
                score += 15
        record_type = (record.employment_type or "").lower()
        asked_type = (employment_type or "").lower()
        if asked_type and record_type:
            if ("intern" in asked_type) != ("intern" in record_type) and not (company and title and company_score >= 70 and title_score >= 70):
                continue
            if asked_type == record_type:
                score += 10
        if not company and not title and len(candidates) == 1:
            score = 80
        scored.append((score, record))
    if not scored:
        return None
    scored.sort(key=lambda item: item[0], reverse=True)
    best_score, best = scored[0]
    if best_score < 70 and (company or title):
        return None
    if best_score < 50:
        return None
    return best


def match_education_record(
    profile: UserProfile,
    *,
    institution: str = "",
    degree: str = "",
    specialization: str = "",
    start_date: str = "",
    end_date: str = "",
    used_ids: set[str] | None = None,
) -> EducationRecord | None:
    used_ids = used_ids or set()
    candidates = [record for record in profile.education if not record.id or record.id not in used_ids]
    if not candidates:
        return None
    scored: list[tuple[int, EducationRecord]] = []
    for record in candidates:
        institution_score = (
            max(_token_score(institution, record.institution), _token_score(institution, record.college)) if institution else 0
        )
        degree_score = _token_score(degree, record.degree) if degree else 0
        specialization_score = _token_score(specialization, record.specialization) if specialization else 0
        if institution and institution_score < 70:
            continue
        if degree and degree_score < 70 and not degrees_equivalent(degree, record.degree):
            if not (institution and institution_score >= 70):
                continue
        score = institution_score + degree_score + specialization_score
        if start_date and (record.start_date or "")[:4] == start_date[:4]:
            score += 15
        record_end = record.end_date or record.graduation_year
        if end_date and record_end and end_date[:4] == record_end[:4]:
            score += 15
        if not institution and not degree and len(candidates) == 1:
            score = 80
        scored.append((score, record))
    if not scored:
        return None
    scored.sort(key=lambda item: item[0], reverse=True)
    best_score, best = scored[0]
    if best_score < 70 and (institution or degree):
        return None
    if best_score < 50:
        return None
    return best


def employment_value(record: EmploymentRecord, category: str) -> str:
    mapping = {
        "current_company": record.company,
        "previous_company": record.company,
        "current_job_title": record.job_title,
        "previous_job_title": record.job_title,
        "employment_type": record.employment_type,
        "employment_start_date": record.start_date,
        "employment_end_date": "Present" if record.currently_working else record.end_date,
        "employment_responsibilities": preferred_role_description(record),
        "current_location": record.location,
        "employment_location": record.location,
    }
    return (mapping.get(category) or "").strip()


def education_value(record: EducationRecord, category: str) -> str:
    mapping = {
        "university": record.institution,
        "college": record.college or record.institution,
        "degree": record.degree,
        "specialization": record.specialization,
        "education_start_date": record.start_date,
        "education_end_date": record.end_date or record.graduation_year,
        "graduation_year": record.graduation_year or (record.end_date[:4] if record.end_date else ""),
        "graduation_status": record.graduation_status,
        "grade": record.grade,
        "cgpa": record.cgpa,
        "education_location": record.country,
    }
    return (mapping.get(category) or "").strip()


def section_facts(fields: list[Any], section_context: str, classifier: Any) -> dict[str, str]:
    facts: dict[str, str] = {}
    for field in fields:
        if (field.section_context or "") != (section_context or ""):
            continue
        category = ""
        if classifier is not None:
            prediction = classifier.predict_one(field.question_text, field.section_context)
            if not prediction.abstained:
                category = prediction.category
        if category and field.current_value:
            facts[category] = field.current_value
        question = (field.question_text or "").lower()
        if field.current_value:
            if "company" in question:
                facts.setdefault("current_company", field.current_value)
            if "job title" in question or question.strip() in {"title", "role"}:
                facts.setdefault("current_job_title", field.current_value)
            if "school" in question or "university" in question or "institution" in question:
                facts.setdefault("university", field.current_value)
            if "degree" in question:
                facts.setdefault("degree", field.current_value)
            if "location" in question or question.strip() in {"city"}:
                facts.setdefault("employment_location", field.current_value)
            if "start" in question or question.strip() in {"from", "from year"}:
                facts.setdefault("employment_start_date", field.current_value)
                facts.setdefault("education_start_date", field.current_value)
            if "end" in question or question.strip() in {"to", "to year"}:
                facts.setdefault("employment_end_date", field.current_value)
                facts.setdefault("education_end_date", field.current_value)
    return facts
