"""Hybrid answer resolution with structured decisions."""

from __future__ import annotations

import re
from typing import Any

from pydantic import BaseModel, Field
from rapidfuzz import fuzz

from app.knowledge.job_analysis import JobAnalysis
from app.ml.categories import (
    ATTESTATION_CATEGORIES,
    OPEN_ENDED_CATEGORIES,
    SENSITIVE_CATEGORIES,
    UNKNOWN_LABEL,
)
from app.ml.inference import QuestionClassifier
from app.ml.intent import extract_question_intent
from app.profile.models import UserProfile
from app.reasoning.dates import detect_date_format, format_date, parse_partial_date
from app.reasoning.experience import experience_band, relevant_years, total_months, total_years
from app.reasoning.formatters import format_address, format_salary, international_phone, national_phone
from app.reasoning.options import (
    authorization_option,
    match_country_code_option,
    match_degree_option,
    match_option,
    match_source_option,
    sponsorship_option,
)
from app.reasoning.precedence import choose_value
from app.reasoning.screening import consent_authorized, employer_from_question, screening_value
from app.reasoning.reconcile import (
    EDUCATION_CATEGORIES,
    EMPLOYMENT_CATEGORIES,
    IDENTITY_CATEGORIES,
    education_value,
    employment_value,
    match_education_record,
    match_employment_record,
    section_facts,
    values_equivalent,
)
from app.reasoning.templates import build_open_ended
from app.resume.models import ParsedResume
from app.storage.db import Database


class FieldInput(BaseModel):
    field_id: str
    question_text: str
    field_type: str = "text"
    available_options: list[str] = Field(default_factory=list)
    required: bool = False
    current_value: str = ""
    section_context: str = ""
    visibility: bool = True
    enabled: bool = True
    validation_status: str = ""
    manual_edit: bool = False


class AnswerDecision(BaseModel):
    field_id: str
    category: str
    predicted_answer: str | None = None
    source: str
    confidence: float
    supporting_evidence: list[str] = Field(default_factory=list)
    validation_status: str = "unvalidated"
    requires_user_input: bool = False
    abstained: bool = False
    option_match: str | None = None


def _full_name(profile: UserProfile) -> str:
    return " ".join(
        part
        for part in [profile.personal.first_name, profile.personal.middle_name, profile.personal.last_name]
        if part
    ).strip()


def _current_job(profile: UserProfile):
    if not profile.employment:
        return None
    return next((item for item in profile.employment if item.currently_working), profile.employment[0])


def _previous_job(profile: UserProfile):
    previous = [item for item in profile.employment if not item.currently_working]
    return previous[0] if previous else None


NON_EMPLOYEE_TYPES = {"internship", "intern", "project", "academic", "volunteer", "freelance"}
EMAIL_RE = re.compile(r"^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$", re.I)
PLACEHOLDER_VALUES = {
    "select",
    "select...",
    "select one",
    "choose",
    "choose...",
    "--",
    "-",
    "n/a",
    "search",
    "type to search",
    "0 items selected",
}


def is_placeholder_value(value: str) -> bool:
    return (value or "").strip().lower() in PLACEHOLDER_VALUES


def is_valid_email(value: str) -> bool:
    return bool(EMAIL_RE.match((value or "").strip()))


def _is_employee_record(record) -> bool:
    employment_type = (record.employment_type or "").strip().lower()
    title = (record.job_title or "").strip().lower()
    if employment_type in NON_EMPLOYEE_TYPES:
        return False
    if "intern" in title or "internship" in title:
        return False
    return True


def _employee_records(profile: UserProfile):
    return [item for item in profile.employment if _is_employee_record(item)]


def _previously_employed_here(profile: UserProfile, job: JobAnalysis | None, question: str = "") -> str:
    company = (job.company_name if job else "").strip().lower()
    question_l = (question or "").lower()
    asks_employee = bool(re_search_employee(question_l))
    records = _employee_records(profile) if asks_employee or "intern" not in question_l else list(profile.employment)
    if "intern" in question_l and "employee" not in question_l and "full-time" not in question_l and "full time" not in question_l:
        records = [
            item
            for item in profile.employment
            if "intern" in (item.job_title or "").lower() or (item.employment_type or "").lower() in {"internship", "intern"}
        ]
    if company:
        for record in records:
            if record.company.strip().lower() == company:
                return "yes"
    preferred = profile.application.previously_worked_for_employer or profile.application.former_employee
    if preferred in {"yes", "no"}:
        return preferred
    return ""


def re_search_employee(question: str) -> bool:
    return any(token in question for token in ("employee", "full-time", "full time", "directly for", "payroll"))


def _currently_employed(profile: UserProfile) -> str:
    employees = _employee_records(profile)
    if any(item.currently_working for item in employees):
        return "yes"
    if profile.application.career_status.strip().lower() == "fresher":
        return "no"
    if employees:
        return "no"
    if profile.employment:
        return "no"
    return ""


def _latest_education(profile: UserProfile):
    return profile.education[0] if profile.education else None


def _resume_value(category: str, resume: ParsedResume | None) -> str:
    if resume is None:
        return ""
    mapping = {
        "first_name": resume.first_name,
        "last_name": resume.last_name,
        "full_name": resume.full_name,
        "email": resume.email,
        "phone_number": resume.phone,
        "linkedin_url": resume.links.get("linkedin_url", ""),
        "github_url": resume.links.get("github_url", ""),
        "technical_skills": ", ".join(resume.skills),
        "programming_languages": ", ".join(resume.skills),
        "certifications": ", ".join(resume.certifications),
        "professional_summary": resume.professional_summary,
        "current_company": resume.employment[0].company if resume.employment else "",
        "current_job_title": resume.employment[0].job_title if resume.employment else "",
        "university": resume.education[0].institution if resume.education else "",
        "college": resume.education[0].institution if resume.education else "",
        "degree": resume.education[0].degree if resume.education else "",
        "graduation_year": resume.education[0].graduation_year if resume.education else "",
        "cgpa": resume.education[0].cgpa if resume.education else "",
    }
    return mapping.get(category, "")


def _profile_value(
    category: str,
    profile: UserProfile,
    job: JobAnalysis | None,
    question: str,
    field_type: str,
    *,
    separate_country_code: bool = False,
) -> str:
    p = profile.personal
    prefs = profile.preferences
    demo = profile.demographics
    edu = _latest_education(profile)
    current = _current_job(profile)
    previous = _previous_job(profile)
    date_fmt = detect_date_format(question, field_type)

    values: dict[str, str] = {
        "first_name": p.first_name,
        "middle_name": p.middle_name,
        "last_name": p.last_name,
        "preferred_name": p.preferred_name or p.first_name,
        "full_name": _full_name(profile),
        "email": p.email,
        "phone_number": (
            national_phone(p.phone, p.phone_country_code)
            if separate_country_code and "international" not in question.lower()
            else international_phone(p.phone, p.phone_country_code)
        ),
        "phone_country_code": p.phone_country_code,
        "phone_extension": ""
        if (profile.application.phone_extension or "").strip().lower() in {"", "none", "n/a", "na"}
        else profile.application.phone_extension.strip(),
        "phone_device_type": profile.application.phone_device_type,
        "how_did_you_hear": profile.application.preferred_job_source,
        "previously_employed_here": _previously_employed_here(profile, job, question),
        "employee_referral": screening_value("employee_referral", profile, job, question),
        "address": p.address,
        "address_line_2": p.address_line_2,
        "city": p.city,
        "state": p.state,
        "country": p.country,
        "postal_code": p.postal_code,
        "current_location": p.current_location or ", ".join(part for part in [p.city, p.country] if part),
        "employment_location": (current.location if current else ""),
        "education_location": edu.country if edu else "",
        "current_company": current.company if current else "",
        "current_job_title": current.job_title if current else "",
        "previous_company": previous.company if previous else "",
        "previous_job_title": previous.job_title if previous else "",
        "employment_type": current.employment_type if current else "",
        "currently_employed": _currently_employed(profile),
        "notice_period": prefs.notice_period,
        "expected_salary": format_salary(prefs.expected_salary, prefs.salary_currency, question),
        "current_salary": format_salary(prefs.current_salary, prefs.salary_currency, question),
        "salary_currency": prefs.salary_currency,
        "available_start_date": prefs.available_start_date,
        "university": edu.institution if edu else "",
        "college": (edu.college or edu.institution) if edu else "",
        "degree": edu.degree if edu else "",
        "specialization": edu.specialization if edu else "",
        "graduation_year": edu.graduation_year if edu else "",
        "graduation_month": edu.graduation_month if edu else "",
        "graduation_status": edu.graduation_status if edu else "",
        "grade": edu.grade if edu else "",
        "cgpa": edu.cgpa if edu else "",
        "gpa_scale": edu.gpa_scale if edu else "",
        "highest_qualification": edu.degree if edu else "",
        "education_country": edu.country if edu else "",
        "honors": edu.honors if edu else "",
        "thesis_title": edu.thesis_title if edu else "",
        "programming_languages": ", ".join(profile.programming_languages),
        "technical_skills": ", ".join(profile.skills or profile.programming_languages),
        "certifications": ", ".join(profile.certifications),
        "languages_spoken": ", ".join(profile.languages_spoken),
        "linkedin_url": profile.links.linkedin_url,
        "github_url": profile.links.github_url,
        "github_username": profile.links.github_username,
        "portfolio_url": profile.links.portfolio_url,
        "personal_website": profile.links.personal_website or profile.links.portfolio_url,
        "twitter_url": profile.links.twitter_url,
        "work_authorization": screening_value("work_authorization", profile, job, question),
        "legally_authorized_to_work": screening_value("legally_authorized_to_work", profile, job, question),
        "visa_sponsorship": screening_value("visa_sponsorship", profile, job, question),
        "require_sponsorship_now": screening_value("require_sponsorship_now", profile, job, question),
        "require_sponsorship_future": screening_value("require_sponsorship_future", profile, job, question),
        "non_compete": screening_value("non_compete", profile, job, question),
        "non_compete_agreement": screening_value("non_compete_agreement", profile, job, question),
        "non_solicitation_agreement": screening_value("non_solicitation_agreement", profile, job, question),
        "relatives_employed_here": screening_value("relatives_employed_here", profile, job, question),
        "relatives_at_company": screening_value("relatives_at_company", profile, job, question),
        "conflict_of_interest": screening_value("conflict_of_interest", profile, job, question),
        "relocation_preference": prefs.relocation_preference,
        "remote_work_preference": prefs.remote_work_preference,
        "travel_willingness": prefs.travel_willingness,
        "preferred_location": prefs.preferred_location,
        "preferred_job_location": prefs.preferred_location,
        "willing_to_commute": prefs.willing_to_commute,
        "overtime_willingness": prefs.overtime_willingness,
        "shift_preference": prefs.shift_preference,
        "timezone": prefs.timezone,
        "work_hours_overlap": prefs.work_hours_overlap,
        "notice_period_negotiable": prefs.notice_period_negotiable,
        "salary_negotiable": prefs.salary_negotiable,
        "expected_hourly_rate": prefs.expected_hourly_rate,
        "desired_job_title": job.job_title if job else "",
    }

    if category in {"employment_start_date"} and current:
        parsed = parse_partial_date(current.start_date)
        return format_date(parsed, date_fmt) if parsed else current.start_date
    if category in {"employment_end_date"} and current:
        if current.currently_working:
            return "Present"
        parsed = parse_partial_date(current.end_date, end=True)
        return format_date(parsed, date_fmt) if parsed else current.end_date
    if category in {"education_start_date"} and edu:
        parsed = parse_partial_date(edu.start_date)
        return format_date(parsed, date_fmt) if parsed else edu.start_date
    if category in {"education_end_date"} and edu:
        parsed = parse_partial_date(edu.end_date or edu.graduation_year, end=True)
        return format_date(parsed, date_fmt) if parsed else (edu.end_date or edu.graduation_year)
    if category == "total_work_experience":
        years = total_years(profile.employment)
        if "month" in question.lower():
            return str(total_months(profile.employment))
        if field_type in {"select", "dropdown", "radio"}:
            return experience_band(years)
        if "integer" in question.lower() or field_type == "number":
            return str(int(round(years)))
        return str(years)
    if category == "relevant_work_experience":
        keywords = (job.required_skills + job.keywords) if job else []
        years = relevant_years(profile.employment, keywords)
        if field_type in {"select", "dropdown", "radio"}:
            return experience_band(years)
        return str(years)
    if category in SENSITIVE_CATEGORIES:
        if demo.disclosure_preference == "prefer_not_to_say":
            return "prefer_not_to_say"
        mapping = {
            "gender": demo.gender,
            "disability_status": demo.disability_status,
            "veteran_status": demo.veteran_status,
            "ethnicity": demo.ethnicity,
            "pronouns": demo.pronouns,
            "nationality": demo.nationality,
            "citizenship_status": demo.citizenship_status,
            "age_range": demo.age_range,
            "disability_accommodation": demo.disability_accommodation,
            "demographic_disclosure_preferences": demo.disclosure_preference,
            "voluntary_self_identification": demo.disclosure_preference,
        }
        return mapping.get(category, "")
    if category == "address" and not p.address:
        return format_address(p)
    return values.get(category, "")


def _approved_match(question: str, profile: UserProfile) -> tuple[str, str] | None:
    best = None
    best_score = 0
    for item in profile.approved_answers:
        score = fuzz.token_set_ratio(question.lower(), item.question.lower())
        keywords = [kw.strip().lower() for kw in item.keywords if len(kw.strip()) >= 3]
        if keywords:
            score = max(score, max(fuzz.partial_ratio(kw, question.lower()) for kw in keywords))
        if score > best_score:
            best_score = score
            best = item
    if best and best_score >= 88:
        return best.answer, best.question
    return None


class AnswerResolver:
    def __init__(self, classifier: QuestionClassifier | None, db: Database | None = None) -> None:
        self.classifier = classifier
        self.db = db

    def resolve_field(
        self,
        field: FieldInput,
        profile: UserProfile,
        resume: ParsedResume | None = None,
        job: JobAnalysis | None = None,
        overrides: dict[str, str] | None = None,
        sibling_categories: set[str] | None = None,
        sibling_fields: list[FieldInput] | None = None,
        section_employment: dict[str, Any] | None = None,
        section_education: dict[str, Any] | None = None,
        employment_sections: set[str] | None = None,
        education_sections: set[str] | None = None,
    ) -> AnswerDecision:
        overrides = overrides or {}
        sibling_categories = sibling_categories or set()
        sibling_fields = sibling_fields or []
        section_employment = section_employment or {}
        section_education = section_education or {}
        employment_sections = employment_sections or set()
        education_sections = education_sections or set()
        evidence: list[str] = []

        existing = (field.current_value or "").strip()
        placeholder = is_placeholder_value(existing)

        if field.manual_edit and existing and not placeholder:
            return AnswerDecision(
                field_id=field.field_id,
                category="manual_edit",
                predicted_answer=existing,
                source="manual_edit",
                confidence=1.0,
                supporting_evidence=["Preserved the user's manual correction for this application session."],
                validation_status="preserved",
                requires_user_input=False,
                abstained=False,
            )

        if field.field_id in overrides and overrides[field.field_id].strip():
            answer = overrides[field.field_id].strip()
            return self._finalize(field, "manual_override", answer, "manual_override", 1.0, ["Exact verified manual override"])

        approved = _approved_match(field.question_text, profile)
        if approved:
            return self._finalize(field, "approved_mapping", approved[0], "approved_answer", 0.96, [f"Matched approved question: {approved[1]}"])

        category = UNKNOWN_LABEL
        confidence = 0.0
        intent = extract_question_intent(field.question_text)
        if intent and intent != field.question_text.strip():
            evidence.append("question_intent")
        if self.classifier is not None:
            prediction = self.classifier.predict_one(field.question_text, field.section_context)
            category = prediction.category
            confidence = prediction.confidence
            evidence.append(f"classifier:{prediction.reason}:{prediction.raw_category}:{prediction.confidence:.3f}")
            if prediction.abstained:
                # Still allow approved/profile heuristics below only if category recovered.
                category = UNKNOWN_LABEL
        else:
            evidence.append("classifier_unavailable")

        if category == UNKNOWN_LABEL and existing and not placeholder and field.validation_status != "invalid":
            return AnswerDecision(
                field_id=field.field_id,
                category="existing_value",
                predicted_answer=existing,
                source="existing_value",
                confidence=1.0,
                supporting_evidence=["Preserved portal data because no verified category was available."],
                validation_status="preserved",
                requires_user_input=False,
                abstained=False,
            )

        if category == UNKNOWN_LABEL:
            return AnswerDecision(
                field_id=field.field_id,
                category=UNKNOWN_LABEL,
                predicted_answer=None,
                source="unknown",
                confidence=confidence,
                supporting_evidence=evidence,
                validation_status="unresolved",
                requires_user_input=field.required,
                abstained=True,
            )

        if category in ATTESTATION_CATEGORIES:
            checked = existing.lower() in {"yes", "true", "checked", "on", "1"} or existing.lower().startswith("yes")
            if checked:
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=existing or "yes",
                    source="existing_value",
                    confidence=1.0,
                    supporting_evidence=evidence + ["Preserved an attestation the user already checked."],
                    validation_status="preserved",
                    requires_user_input=False,
                    abstained=False,
                )
            employer = employer_from_question(field.question_text, job)
            version_match = re.search(r"\bversion\s*[:#]?\s*([A-Za-z0-9._-]+)", field.question_text, re.I)
            consent_type = "privacy" if category == "consent_privacy" else "terms" if category == "terms_agreement" else category
            if category in {"consent_privacy", "terms_agreement"} and consent_authorized(
                profile,
                employer,
                consent_type,
                version_match.group(1) if version_match else "",
            ):
                return self._finalize(
                    field,
                    category,
                    "yes",
                    "authorized_consent",
                    1.0,
                    evidence + ["Used an explicitly authorized employer policy consent."],
                )
            return AnswerDecision(
                field_id=field.field_id,
                category=category,
                predicted_answer=None,
                source="attestation",
                confidence=confidence,
                supporting_evidence=evidence + ["Mandatory personal attestation requires explicit user authorization."],
                validation_status="requires_user",
                requires_user_input=True,
                abstained=True,
            )

        if category == "marketing_consent":
            configured = (profile.application.marketing_consent or "").strip()
            if not configured:
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=None,
                    source="profile",
                    confidence=confidence,
                    supporting_evidence=evidence + ["Optional marketing consent was left unanswered."],
                    validation_status="unresolved",
                    requires_user_input=False,
                    abstained=True,
                )

        section_key_early = field.section_context or field.field_id
        if section_key_early in employment_sections and category in {"city", "current_location", "employment_location"}:
            category = "employment_location"
            evidence.append("employment_location_context")
        elif section_key_early in education_sections and category in {"city", "current_location", "education_location"}:
            category = "education_location"
            evidence.append("education_location_context")

        if category in OPEN_ENDED_CATEGORIES and category != "employment_responsibilities":
            generated = build_open_ended(category, profile, resume, job)
            if not generated:
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=None,
                    source="open_ended",
                    confidence=confidence,
                    supporting_evidence=evidence + ["Insufficient verified facts or configured motivations."],
                    validation_status="unresolved",
                    requires_user_input=field.required,
                    abstained=True,
                )
            return self._finalize(field, category, generated, "template", confidence, evidence)

        facts = section_facts(sibling_fields or [field], field.section_context, self.classifier)
        section_key = field.section_context or field.field_id
        matched_employment = section_employment.get(section_key)
        matched_education = section_education.get(section_key)
        if matched_employment:
            evidence.append(f"matched_employment:{matched_employment.id}")
        if matched_education:
            evidence.append(f"matched_education:{matched_education.id}")

        profile_value = _profile_value(
            category,
            profile,
            job,
            field.question_text,
            field.field_type,
            separate_country_code="phone_country_code" in sibling_categories,
        )
        if section_key in employment_sections and category in EMPLOYMENT_CATEGORIES:
            profile_value = employment_value(matched_employment, category) if matched_employment else ""
        if section_key in employment_sections and category == "currently_employed" and matched_employment:
            profile_value = "yes" if matched_employment.currently_working else "no"
        if section_key in education_sections and category in EDUCATION_CATEGORIES:
            profile_value = education_value(matched_education, category) if matched_education else ""
        if category in {"employment_start_date", "employment_end_date", "education_start_date", "education_end_date"} and profile_value:
            if not (category == "employment_end_date" and profile_value.lower() == "present"):
                parsed = parse_partial_date(profile_value, end=category.endswith("end_date"))
                if parsed:
                    profile_value = format_date(parsed, detect_date_format(field.question_text, field.field_type))
        if category == "employment_responsibilities" and not profile_value and section_key not in employment_sections:
            profile_value = build_open_ended(category, profile, resume, job) or ""
        resume_value = _resume_value(category, resume)
        if category in {"phone_number", "phone_country_code", "phone_extension", "phone_device_type", "email", "first_name", "last_name"}:
            resume_value = ""
        value, source = choose_value(category, profile_value, resume_value)
        evidence.append(f"value_source:{source}")

        if category == "phone_extension" and not value:
            return AnswerDecision(
                field_id=field.field_id,
                category=category,
                predicted_answer="",
                source="profile",
                confidence=confidence,
                supporting_evidence=evidence + ["Verified profile has no phone extension."],
                validation_status="clear_optional",
                requires_user_input=False,
                abstained=False,
            )

        if category in {"visa_sponsorship", "require_sponsorship_now", "require_sponsorship_future"}:
            mapped = sponsorship_option(value, field.available_options, field.question_text)
            if mapped:
                value = mapped
                evidence.append("sponsorship_option_mapping")
        elif category in {"work_authorization", "legally_authorized_to_work"}:
            mapped = authorization_option(value, field.available_options, field.question_text)
            if mapped:
                value = mapped
                evidence.append("authorization_option_mapping")
        elif category == "how_did_you_hear" and field.available_options:
            mapped = match_source_option(value, field.available_options)
            if mapped:
                value = mapped
                evidence.append("source_option_mapping")
            else:
                value = profile.application.preferred_job_source or value

        if category == "email" and value and not is_valid_email(value):
            return AnswerDecision(
                field_id=field.field_id,
                category=category,
                predicted_answer=None,
                source=source,
                confidence=confidence,
                supporting_evidence=evidence + ["Verified profile email failed format validation."],
                validation_status="unresolved",
                requires_user_input=True,
                abstained=True,
            )
        screening_categories = {
            "non_compete",
            "non_compete_agreement",
            "non_solicitation_agreement",
            "relatives_employed_here",
            "relatives_at_company",
            "conflict_of_interest",
            "work_authorization",
            "legally_authorized_to_work",
            "visa_sponsorship",
            "require_sponsorship_now",
            "require_sponsorship_future",
            "employee_referral",
            "previously_employed_here",
        }
        if not value:
            if category in screening_categories:
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=None,
                    source=source,
                    confidence=confidence,
                    supporting_evidence=evidence + ["Verified screening answer is not configured."],
                    validation_status="unresolved",
                    requires_user_input=True,
                    abstained=True,
                )
            if existing and not placeholder and field.validation_status != "invalid":
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=existing,
                    source="existing_value",
                    confidence=confidence,
                    supporting_evidence=evidence + ["Preserved portal data because no verified value was available."],
                    validation_status="preserved",
                    requires_user_input=False,
                    abstained=False,
                )
            return AnswerDecision(
                field_id=field.field_id,
                category=category,
                predicted_answer=None,
                source=source,
                confidence=confidence,
                supporting_evidence=evidence + ["No verified value available."],
                validation_status="unresolved",
                requires_user_input=field.required,
                abstained=True,
            )
        if existing and not placeholder and values_equivalent(category, existing, value) and field.validation_status != "invalid":
            return AnswerDecision(
                field_id=field.field_id,
                category=category,
                predicted_answer=existing,
                source="existing_value",
                confidence=1.0,
                supporting_evidence=evidence + ["Portal value already matches the verified answer."],
                validation_status="preserved",
                requires_user_input=False,
                abstained=False,
            )
        if existing and not placeholder and not values_equivalent(category, existing, value):
            evidence.append("corrected_portal_value")
            if category in IDENTITY_CATEGORIES:
                evidence.append("identity_reconciliation")
            if category in EMPLOYMENT_CATEGORIES:
                evidence.append("employment_reconciliation")
            if category in EDUCATION_CATEGORIES:
                evidence.append("education_reconciliation")
        return self._finalize(field, category, value, source if source != "none" else "profile", confidence, evidence)

    def _finalize(
        self,
        field: FieldInput,
        category: str,
        answer: str,
        source: str,
        confidence: float,
        evidence: list[str],
    ) -> AnswerDecision:
        option_match = None
        predicted = answer
        if field.available_options:
            if category == "how_did_you_hear":
                option_match = match_source_option(answer, field.available_options)
            elif category == "phone_country_code":
                option_match = match_country_code_option(answer, field.available_options)
            elif category in {"degree", "highest_qualification"}:
                option_match = match_degree_option(answer, field.available_options)
            else:
                option_match = match_option(answer, field.available_options)
            if option_match is None and category == "how_did_you_hear":
                predicted = answer
            elif option_match is None:
                return AnswerDecision(
                    field_id=field.field_id,
                    category=category,
                    predicted_answer=None,
                    source=source,
                    confidence=confidence,
                    supporting_evidence=evidence + ["No existing dropdown option matched the verified answer."],
                    validation_status="option_mismatch",
                    requires_user_input=field.required,
                    abstained=True,
                )
            else:
                predicted = option_match
        return AnswerDecision(
            field_id=field.field_id,
            category=category,
            predicted_answer=predicted,
            source=source,
            confidence=confidence,
            supporting_evidence=evidence,
            validation_status="ready",
            requires_user_input=False,
            abstained=False,
            option_match=option_match,
        )

    def resolve_many(
        self,
        fields: list[FieldInput],
        profile: UserProfile,
        resume: ParsedResume | None = None,
        job: JobAnalysis | None = None,
        overrides: dict[str, str] | None = None,
    ) -> list[AnswerDecision]:
        sibling_categories: set[str] = set()
        for field in fields:
            ruled = None
            if self.classifier is not None:
                prediction = self.classifier.predict_one(field.question_text, field.section_context)
                if not prediction.abstained:
                    ruled = prediction.category
            if ruled:
                sibling_categories.add(ruled)
        used_employment_ids: set[str] = set()
        used_education_ids: set[str] = set()
        section_employment: dict[str, Any] = {}
        section_education: dict[str, Any] = {}
        employment_sections: set[str] = set()
        education_sections: set[str] = set()
        section_facts_by_key: dict[str, dict[str, str]] = {}
        sections = []
        for field in fields:
            key = field.section_context or field.field_id
            if key not in sections:
                sections.append(key)
        for section in sections:
            section_fields = [item for item in fields if (item.section_context or item.field_id) == section]
            facts = section_facts(section_fields, section_fields[0].section_context if section_fields else "", self.classifier)
            section_facts_by_key[section] = facts
            section_text = (section_fields[0].section_context if section_fields else section).lower()
            if any(token in section_text for token in ("experience", "employment", "work history")) or any(
                (item.question_text or "").lower() in {"company", "job title", "role description"} for item in section_fields
            ):
                employment_sections.add(section)
                matched = match_employment_record(
                    profile,
                    company=facts.get("current_company") or "",
                    title=facts.get("current_job_title") or "",
                    start_date=facts.get("employment_start_date") or "",
                    end_date=facts.get("employment_end_date") or "",
                    employment_type=facts.get("employment_type") or "",
                    used_ids=used_employment_ids,
                )
                if matched:
                    section_employment[section] = matched
                    if matched.id:
                        used_employment_ids.add(matched.id)
            if "education" in section_text or any(
                token in (item.question_text or "").lower() for item in section_fields for token in ("school", "university", "degree")
            ):
                education_sections.add(section)
                matched_edu = match_education_record(
                    profile,
                    institution=facts.get("university") or facts.get("college") or "",
                    degree=facts.get("degree") or "",
                    specialization=facts.get("specialization") or "",
                    start_date=facts.get("education_start_date") or "",
                    end_date=facts.get("education_end_date") or facts.get("graduation_year") or "",
                    used_ids=used_education_ids,
                )
                if matched_edu:
                    section_education[section] = matched_edu
                    if matched_edu.id:
                        used_education_ids.add(matched_edu.id)
        unmatched_employment = [section for section in sections if section in employment_sections and section not in section_employment]
        unused_employment = [record for record in profile.employment if not record.id or record.id not in used_employment_ids]
        if len(unmatched_employment) == 1 and len(unused_employment) == 1:
            facts = section_facts_by_key.get(unmatched_employment[0], {})
            company = facts.get("current_company") or ""
            title = facts.get("current_job_title") or ""
            if (not company and not title) or len(employment_sections) == 1:
                section_employment[unmatched_employment[0]] = unused_employment[0]
                if unused_employment[0].id:
                    used_employment_ids.add(unused_employment[0].id)
        unmatched_education = [section for section in sections if section in education_sections and section not in section_education]
        unused_education = [record for record in profile.education if not record.id or record.id not in used_education_ids]
        if len(unmatched_education) == 1 and len(unused_education) == 1:
            facts = section_facts_by_key.get(unmatched_education[0], {})
            institution = facts.get("university") or facts.get("college") or ""
            degree = facts.get("degree") or ""
            if (not institution and not degree) or len(education_sections) == 1:
                section_education[unmatched_education[0]] = unused_education[0]
        return [
            self.resolve_field(
                field,
                profile,
                resume,
                job,
                overrides,
                sibling_categories,
                fields,
                section_employment,
                section_education,
                employment_sections,
                education_sections,
            )
            for field in fields
        ]
