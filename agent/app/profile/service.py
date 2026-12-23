"""Profile persistence, import/export, and migration from extension storage."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from app.config import FIXTURE_IDENTITY_MARKERS, is_production_data_dir
from app.profile.models import PolicyConsent, UserProfile
from app.storage.db import Database

PROFILE_KEY = "user_profile"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ensure_ids(profile: UserProfile) -> UserProfile:
    for record in profile.education:
        if not record.id:
            record.id = f"edu_{uuid4()}"
    for record in profile.employment:
        if not record.id:
            record.id = f"emp_{uuid4()}"
    for record in profile.projects:
        if not record.id:
            record.id = f"prj_{uuid4()}"
    for record in profile.approved_answers:
        if not record.id:
            record.id = f"ans_{uuid4()}"
    return profile


class ProfileService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def get(self) -> UserProfile:
        raw = self.db.get_json(PROFILE_KEY, default=None)
        if not raw:
            return UserProfile()
        return UserProfile.model_validate(raw)

    def authorize_consent(
        self,
        *,
        employer: str,
        consent_type: str,
        policy_version: str,
        authorized: bool = True,
        confirmed_read: bool = True,
    ) -> UserProfile:
        profile = self.get()
        employer = employer.strip()
        consent_type = consent_type.strip()
        policy_version = policy_version.strip()
        if not employer or not consent_type or not policy_version:
            return profile
        updated = False
        for item in profile.policy_consents:
            if (
                item.employer.strip().lower() == employer.lower()
                and item.consent_type.strip().lower() == consent_type.lower()
                and item.policy_version.strip().lower() == policy_version.lower()
            ):
                item.authorized = authorized
                item.confirmed_read = confirmed_read
                updated = True
                break
        if not updated:
            profile.policy_consents.append(
                PolicyConsent(
                    employer=employer,
                    consent_type=consent_type,
                    policy_version=policy_version,
                    authorized=authorized,
                    confirmed_read=confirmed_read,
                )
            )
        return self.save(profile)

    def save(self, profile: UserProfile) -> UserProfile:
        profile = _ensure_ids(profile)
        profile.updated_at = _now()
        self.db.set_json(PROFILE_KEY, profile.model_dump(), encrypted=True)
        return profile

    def export_data(self) -> dict[str, Any]:
        return self.get().model_dump()

    def import_data(self, payload: dict[str, Any]) -> UserProfile:
        profile = UserProfile.model_validate(payload)
        return self.save(profile)

    def migrate_extension_profile(self, payload: dict[str, Any]) -> UserProfile:
        """Merge a chrome.storage.local profile without inventing missing facts."""
        current = self.get()
        personal = payload.get("personal") or {}
        incoming_blob = " ".join(
            str(personal.get(key) or payload.get(key) or "")
            for key in ("firstName", "lastName", "email", "phone", "first_name", "last_name")
        ).lower()
        if is_production_data_dir(self.db.path.parent) and any(marker in incoming_blob for marker in FIXTURE_IDENTITY_MARKERS):
            return current
        mapping = {
            "firstName": "first_name",
            "middleName": "middle_name",
            "lastName": "last_name",
            "email": "email",
            "phone": "phone",
            "address": "address",
            "city": "city",
            "state": "state",
            "country": "country",
            "postalCode": "postal_code",
        }
        for src, dest in mapping.items():
            value = str(personal.get(src) or payload.get(src) or "").strip()
            if value and not getattr(current.personal, dest):
                setattr(current.personal, dest, value)
        links = payload.get("links") or {}
        link_map = {
            "linkedinUrl": "linkedin_url",
            "githubUrl": "github_url",
            "portfolioUrl": "portfolio_url",
        }
        for src, dest in link_map.items():
            value = str(links.get(src) or "").strip()
            if value and not getattr(current.links, dest):
                setattr(current.links, dest, value)
        if payload.get("workAuthorized") and not current.preferences.work_authorized:
            current.preferences.work_authorized = payload["workAuthorized"]
        if payload.get("sponsorshipRequired") and not current.preferences.sponsorship_required:
            current.preferences.sponsorship_required = payload["sponsorshipRequired"]
        if payload.get("education") and not current.education:
            for item in payload["education"]:
                current.education.append(
                    {
                        "id": item.get("id") or "",
                        "institution": item.get("institution") or "",
                        "degree": item.get("degree") or "",
                        "specialization": item.get("specialization") or "",
                        "start_date": item.get("startYear") or "",
                        "graduation_year": item.get("graduationYear") or "",
                        "graduation_status": item.get("graduationStatus") or "",
                        "cgpa": item.get("cgpa") or "",
                    }
                )
        if payload.get("employment") and not current.employment:
            for item in payload["employment"]:
                current.employment.append(
                    {
                        "id": item.get("id") or "",
                        "company": item.get("company") or "",
                        "job_title": item.get("jobTitle") or "",
                        "employment_type": item.get("employmentType") or "",
                        "start_date": item.get("startDate") or "",
                        "end_date": item.get("endDate") or "",
                        "currently_working": bool(item.get("currentlyWorking")),
                        "responsibilities": item.get("responsibilities") or "",
                        "resume_description": item.get("resumeDescription") or item.get("responsibilities") or "",
                        "preferred_description": item.get("preferredDescription") or "",
                        "location": item.get("location") or "",
                    }
                )
        return self.save(UserProfile.model_validate(current.model_dump()))
