"""Verified screening-answer lookup. Legal declarations are never inferred."""

from __future__ import annotations

import re

from app.knowledge.job_analysis import JobAnalysis
from app.profile.models import UserProfile

COUNTRY_ALIASES = {
    "us": "united states",
    "usa": "united states",
    "u.s.": "united states",
    "u.s.a.": "united states",
    "united states of america": "united states",
    "uk": "united kingdom",
    "u.k.": "united kingdom",
    "in": "india",
}

NAMED_COUNTRIES = [
    "united states of america",
    "united states",
    "united kingdom",
    "india",
    "canada",
    "australia",
    "germany",
    "singapore",
]

INDIA_LOCATION_TOKENS = (
    "india",
    "hyderabad",
    "telangana",
    "bengaluru",
    "bangalore",
    "mumbai",
    "delhi",
    "pune",
    "chennai",
    "kurnool",
    "noida",
    "gurugram",
    "gurgaon",
)

US_LOCATION_TOKENS = (
    "united states",
    "usa",
    "u.s.",
)


def _norm(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def normalize_country(value: str) -> str:
    text = _norm(value)
    return COUNTRY_ALIASES.get(text, text)


def country_from_location(location: str) -> str:
    text = _norm(location)
    if not text:
        return ""
    for country in NAMED_COUNTRIES:
        if country in text:
            return normalize_country(country)
    if any(token in text for token in INDIA_LOCATION_TOKENS):
        return "india"
    if any(token in text for token in US_LOCATION_TOKENS):
        return "united states"
    return ""


def question_is_country_scoped(question: str) -> bool:
    text = _norm(question)
    if any(country in text for country in NAMED_COUNTRIES):
        return True
    if re.search(r"\b(usa|u\.s\.a\.|u\.s\.)\b", text):
        return True
    return bool(
        re.search(
            r"position'?s country|this country|the country|country of (the )?(job|position|employment)|"
            r"country in which this position|country where (this|the) (position|job|role)",
            text,
        )
    )


def country_from_question(question: str, job: JobAnalysis | None = None) -> str:
    text = _norm(question)
    for country in NAMED_COUNTRIES:
        if country in text:
            return normalize_country(country)
    if re.search(r"\b(usa|u\.s\.a\.|u\.s\.)\b", text):
        return "united states"
    location_country = country_from_location(job.location if job else "")
    if question_is_country_scoped(question):
        return location_country
    return location_country


def employer_from_question(question: str, job: JobAnalysis | None = None) -> str:
    company = _norm(job.company_name if job else "")
    if company:
        return company
    match = re.search(r"(?:by|at|with|for)\s+([A-Z][\w.&-]+)", question or "")
    return _norm(match.group(1) if match else "")


def _map_lookup(mapping: dict[str, str], key: str) -> str:
    if not key:
        return ""
    normalized = {_norm(item_key): (item_value or "").strip() for item_key, item_value in (mapping or {}).items()}
    if key in normalized and normalized[key]:
        return normalized[key]
    for item_key, item_value in normalized.items():
        if item_value and (key == item_key or key in item_key or item_key in key):
            return item_value
    return ""


def screening_value(category: str, profile: UserProfile, job: JobAnalysis | None, question: str) -> str:
    screening = profile.screening
    country = country_from_question(question, job)
    employer = employer_from_question(question, job)
    scoped = question_is_country_scoped(question)
    if category in {"non_compete", "non_compete_agreement"}:
        return (screening.non_compete or screening.non_solicitation or "").strip()
    if category in {"non_solicitation", "non_solicitation_agreement"}:
        return (screening.non_solicitation or screening.non_compete or "").strip()
    if category in {"work_authorization", "legally_authorized_to_work"}:
        specific = _map_lookup(screening.work_authorization_by_country, country)
        if specific:
            return specific
        if country:
            return ""
        return (profile.preferences.work_authorized or "").strip()
    if category in {"visa_sponsorship", "require_sponsorship_now", "require_sponsorship_future"}:
        specific = _map_lookup(screening.sponsorship_by_country, country)
        if specific:
            return specific
        if country:
            return ""
        if category == "require_sponsorship_future" and profile.preferences.sponsorship_required_future:
            return profile.preferences.sponsorship_required_future
        return (profile.preferences.sponsorship_required or "").strip()
    if category in {"relatives_employed_here", "relatives_at_company"}:
        specific = _map_lookup(screening.relatives_by_employer, employer)
        if specific:
            return specific
        return (screening.relatives_at_company or "").strip()
    if category == "conflict_of_interest":
        return (screening.conflict_of_interest or "").strip()
    if category == "previously_employed_here":
        return ""
    if category == "employee_referral":
        configured = (profile.application.employee_referral or "").strip()
        return configured or "no"
    if category == "notice_period":
        return (profile.preferences.notice_period or "").strip()
    if category == "expected_salary":
        return (profile.preferences.expected_salary or "").strip()
    if category == "relocation_preference":
        return (profile.preferences.relocation_preference or "").strip()
    if category == "travel_willingness":
        return (profile.preferences.travel_willingness or "").strip()
    if category == "available_start_date":
        return (profile.preferences.available_start_date or "").strip()
    return ""


def consent_authorized(profile: UserProfile, employer: str, consent_type: str, policy_version: str = "") -> bool:
    wanted_employer = _norm(employer)
    wanted_type = _norm(consent_type)
    wanted_version = _norm(policy_version)
    for item in profile.policy_consents:
        if not item.authorized:
            continue
        if wanted_employer and _norm(item.employer) and _norm(item.employer) != wanted_employer:
            continue
        if wanted_type and _norm(item.consent_type) and _norm(item.consent_type) != wanted_type:
            continue
        if wanted_version and _norm(item.policy_version) and _norm(item.policy_version) != wanted_version:
            continue
        return True
    return False
