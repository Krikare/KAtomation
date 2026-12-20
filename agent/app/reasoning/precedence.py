"""Field-specific precedence between verified profile data and CV extraction."""

from __future__ import annotations

from app.profile.models import UserProfile
from app.resume.models import ParsedResume

# Verified profile wins for identity and legal facts. CV may fill empty professional fields.
PROFILE_WINS = {
    "first_name",
    "middle_name",
    "last_name",
    "preferred_name",
    "email",
    "phone_number",
    "phone_country_code",
    "phone_extension",
    "phone_device_type",
    "address",
    "city",
    "state",
    "country",
    "postal_code",
    "work_authorization",
    "visa_sponsorship",
    "gender",
    "disability_status",
    "veteran_status",
    "ethnicity",
}


def choose_value(category: str, profile_value: str, resume_value: str) -> tuple[str, str]:
    profile_value = (profile_value or "").strip()
    resume_value = (resume_value or "").strip()
    if category in PROFILE_WINS:
        if profile_value:
            return profile_value, "profile"
        if resume_value:
            return resume_value, "resume"
        return "", "none"
    if profile_value:
        return profile_value, "profile"
    if resume_value:
        return resume_value, "resume"
    return "", "none"


def merge_resume_into_profile(profile: UserProfile, resume: ParsedResume) -> UserProfile:
    """Fill only empty professional fields from a parsed CV. Never overwrite verified identity."""
    if not profile.personal.first_name and resume.first_name:
        # Do not silently treat extracted names as verified identity.
        pass
    if not profile.skills and resume.skills:
        profile.skills = list(resume.skills)
    if not profile.links.linkedin_url and resume.links.get("linkedin_url"):
        profile.links.linkedin_url = resume.links["linkedin_url"]
    if not profile.links.github_url and resume.links.get("github_url"):
        profile.links.github_url = resume.links["github_url"]
    if not profile.certifications and resume.certifications:
        profile.certifications = list(resume.certifications)
    if not profile.open_ended.professional_summary and resume.professional_summary:
        profile.open_ended.professional_summary = resume.professional_summary
    return profile
