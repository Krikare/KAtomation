"""Pydantic models for the verified personal knowledge base."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

DisclosurePreference = Literal["", "disclose", "prefer_not_to_say"]
YesNo = Literal["", "yes", "no", "prefer_not_to_say"]


class PersonalInfo(BaseModel):
    first_name: str = ""
    middle_name: str = ""
    last_name: str = ""
    preferred_name: str = ""
    email: str = ""
    phone: str = ""
    phone_country_code: str = ""
    address: str = ""
    address_line_2: str = ""
    city: str = ""
    state: str = ""
    country: str = ""
    postal_code: str = ""
    current_location: str = ""


class EducationRecord(BaseModel):
    id: str = ""
    institution: str = ""
    college: str = ""
    degree: str = ""
    specialization: str = ""
    start_date: str = ""
    end_date: str = ""
    graduation_year: str = ""
    graduation_month: str = ""
    graduation_status: str = ""
    grade: str = ""
    cgpa: str = ""
    gpa_scale: str = ""
    country: str = ""
    honors: str = ""
    thesis_title: str = ""


class EmploymentRecord(BaseModel):
    id: str = ""
    company: str = ""
    job_title: str = ""
    employment_type: str = ""
    start_date: str = ""
    end_date: str = ""
    currently_working: bool = False
    responsibilities: str = ""
    resume_description: str = ""
    preferred_description: str = ""
    location: str = ""


class ProjectRecord(BaseModel):
    id: str = ""
    name: str = ""
    description: str = ""
    technologies: list[str] = Field(default_factory=list)
    url: str = ""


class ProfessionalLinks(BaseModel):
    linkedin_url: str = ""
    github_url: str = ""
    github_username: str = ""
    portfolio_url: str = ""
    personal_website: str = ""
    twitter_url: str = ""


class ScreeningPreferences(BaseModel):
    non_compete: YesNo = ""
    non_solicitation: YesNo = ""
    conflict_of_interest: YesNo = ""
    relatives_at_company: YesNo = ""
    work_authorization_by_country: dict[str, YesNo] = Field(default_factory=dict)
    sponsorship_by_country: dict[str, YesNo] = Field(default_factory=dict)
    relatives_by_employer: dict[str, YesNo] = Field(default_factory=dict)


class ApplicationPreferences(BaseModel):
    career_status: str = ""
    previously_worked_for_employer: YesNo = ""
    former_employee: YesNo = ""
    employee_referral: YesNo = "no"
    preferred_job_source: str = ""
    phone_device_type: str = ""
    phone_extension: str = ""
    marketing_consent: YesNo = ""
    manual_overrides: dict[str, str] = Field(default_factory=dict)


class PolicyConsent(BaseModel):
    employer: str = ""
    policy_version: str = ""
    consent_type: str = ""
    authorized: bool = False
    confirmed_read: bool = False


class WorkPreferences(BaseModel):
    work_authorized: YesNo = ""
    sponsorship_required: YesNo = ""
    sponsorship_required_future: YesNo = ""
    relocation_preference: YesNo = ""
    remote_work_preference: str = ""
    travel_willingness: str = ""
    preferred_location: str = ""
    notice_period: str = ""
    notice_period_negotiable: YesNo = ""
    expected_salary: str = ""
    current_salary: str = ""
    salary_currency: str = ""
    salary_negotiable: YesNo = ""
    expected_hourly_rate: str = ""
    available_start_date: str = ""
    willing_to_commute: YesNo = ""
    overtime_willingness: YesNo = ""
    shift_preference: str = ""
    timezone: str = ""
    work_hours_overlap: str = ""


class DemographicPreferences(BaseModel):
    disclosure_preference: DisclosurePreference = "prefer_not_to_say"
    gender: str = ""
    disability_status: str = ""
    veteran_status: str = ""
    ethnicity: str = ""
    pronouns: str = ""
    nationality: str = ""
    citizenship_status: str = ""
    age_range: str = ""
    disability_accommodation: str = ""


class OpenEndedPreferences(BaseModel):
    professional_summary: str = ""
    career_goals: str = ""
    why_this_company_notes: str = ""
    why_this_role_notes: str = ""
    motivations: str = ""
    cover_letter_template_notes: str = ""


class AutomationPreferences(BaseModel):
    automatic_application: bool = True
    automatic_submission: bool = False
    authorized_origins: list[str] = Field(default_factory=list)


class ApprovedAnswer(BaseModel):
    id: str = ""
    question: str = ""
    answer: str = ""
    category: str = "custom"
    keywords: list[str] = Field(default_factory=list)


class UserProfile(BaseModel):
    personal: PersonalInfo = Field(default_factory=PersonalInfo)
    education: list[EducationRecord] = Field(default_factory=list)
    employment: list[EmploymentRecord] = Field(default_factory=list)
    projects: list[ProjectRecord] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)
    programming_languages: list[str] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    languages_spoken: list[str] = Field(default_factory=list)
    links: ProfessionalLinks = Field(default_factory=ProfessionalLinks)
    preferences: WorkPreferences = Field(default_factory=WorkPreferences)
    demographics: DemographicPreferences = Field(default_factory=DemographicPreferences)
    open_ended: OpenEndedPreferences = Field(default_factory=OpenEndedPreferences)
    automation: AutomationPreferences = Field(default_factory=AutomationPreferences)
    application: ApplicationPreferences = Field(default_factory=ApplicationPreferences)
    screening: ScreeningPreferences = Field(default_factory=ScreeningPreferences)
    policy_consents: list[PolicyConsent] = Field(default_factory=list)
    approved_answers: list[ApprovedAnswer] = Field(default_factory=list)
    updated_at: str = ""
