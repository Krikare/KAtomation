"""Request and response schemas."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from app.reasoning.resolver import FieldInput


class ClassifyRequest(BaseModel):
    questions: list[str]
    section_contexts: list[str] = Field(default_factory=list)


class ResolveRequest(BaseModel):
    fields: list[FieldInput]
    job_text: str = ""
    company_name: str = ""
    job_title: str = ""
    job_reference_id: str = ""
    location: str = ""
    cv_id: str = ""
    overrides: dict[str, str] = Field(default_factory=dict)


class JobAnalyzeRequest(BaseModel):
    text: str
    company_name: str = ""
    job_title: str = ""
    job_reference_id: str = ""
    location: str = ""


class ConsentAuthorizeRequest(BaseModel):
    employer: str
    consent_type: str
    policy_version: str
    authorized: bool = True
    confirmed_read: bool = True


class CorrectionSaveRequest(BaseModel):
    question: str
    category: str = ""
    answer: str
    persist: str = "preference"
    employment_id: str = ""
    education_id: str = ""
    company: str = ""
    job_title: str = ""


class FeedbackRequest(BaseModel):
    question: str
    category: str
    previous_category: str = ""
    verified: bool = True
    answer: str = ""


class SessionUpdate(BaseModel):
    id: str = ""
    tab_id: int | None = None
    origin: str = ""
    state: str = "IDLE"
    payload: dict[str, Any] = Field(default_factory=dict)


class HistoryUpdate(BaseModel):
    id: str = ""
    company_name: str = ""
    job_title: str = ""
    job_reference_id: str = ""
    job_url: str = ""
    platform: str = ""
    application_identifier: str = ""
    cv_identifier: str = ""
    status: str = "IN_PROGRESS"
    confirmation: str = ""
    errors: str = ""
    model_version: str = ""
    payload: dict[str, Any] = Field(default_factory=dict)
