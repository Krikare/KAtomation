"""Authenticated local API routes."""

from __future__ import annotations

import base64
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse

from app.api.schemas import (
    ClassifyRequest,
    ConsentAuthorizeRequest,
    CorrectionSaveRequest,
    FeedbackRequest,
    HistoryUpdate,
    JobAnalyzeRequest,
    ResolveRequest,
    SessionUpdate,
)
from app.knowledge.job_analysis import analyze_job_description
from app.ml.feedback import FeedbackService
from app.ml.loader import load_metadata, model_available
from app.profile.models import ApprovedAnswer, UserProfile
from app.profile.service import ProfileService
from app.resume.parser import parse_resume
from app.security.keychain import get_or_create_api_token

router = APIRouter()


def _state(request: Request) -> dict[str, Any]:
    return request.app.state.services


@router.get("/v1/pair")
def pair(request: Request) -> dict[str, str]:
    origin = request.headers.get("origin") or ""
    if origin and not origin.startswith("chrome-extension://") and origin not in {
        "http://127.0.0.1:8765",
        "http://localhost:8765",
    }:
        raise HTTPException(status_code=403, detail="Pairing is limited to the local extension.")
    return {"token": get_or_create_api_token(), "backend": "http://127.0.0.1:8765"}


@router.get("/pair", response_class=HTMLResponse)
def pair_page() -> str:
    token = get_or_create_api_token()
    return f"""<!doctype html>
<html><head><meta charset="utf-8"><title>KAtomation pairing</title></head>
<body style="font-family:sans-serif;max-width:640px;margin:40px auto">
<h1>KAtomation local pairing</h1>
<p>Copy this token into the extension options page. It never leaves this computer.</p>
<code id="token">{token}</code>
</body></html>"""


@router.get("/v1/status")
def status(request: Request) -> dict[str, Any]:
    services = _state(request)
    classifier = services.get("classifier")
    metadata = load_metadata()
    profile = services["profiles"].get()
    return {
        "backend": "ok",
        "model_available": model_available() and classifier is not None,
        "model_version": metadata.get("model_version"),
        "profile_configured": bool(profile.personal.email or profile.personal.first_name),
        "automatic_application": profile.automation.automatic_application,
        "automatic_submission": profile.automation.automatic_submission,
        "storage_kind": services["config"].storage_kind,
    }


@router.get("/v1/profile")
def get_profile(request: Request) -> dict[str, Any]:
    return _state(request)["profiles"].get().model_dump()


@router.put("/v1/profile")
def put_profile(request: Request, profile: UserProfile) -> dict[str, Any]:
    saved = _state(request)["profiles"].save(profile)
    return saved.model_dump()


@router.post("/v1/profile/consents")
def authorize_profile_consent(request: Request, payload: ConsentAuthorizeRequest) -> dict[str, Any]:
    saved = _state(request)["profiles"].authorize_consent(
        employer=payload.employer,
        consent_type=payload.consent_type,
        policy_version=payload.policy_version,
        authorized=payload.authorized,
        confirmed_read=payload.confirmed_read,
    )
    return saved.model_dump()


@router.get("/v1/profile/export")
def export_profile(request: Request) -> dict[str, Any]:
    return _state(request)["profiles"].export_data()


@router.post("/v1/profile/import")
def import_profile(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    return _state(request)["profiles"].import_data(payload).model_dump()


@router.post("/v1/profile/migrate-extension")
def migrate_profile(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    return _state(request)["profiles"].migrate_extension_profile(payload).model_dump()


@router.post("/v1/resume/parse")
async def parse_resume_upload(
    request: Request,
    file: UploadFile | None = File(default=None),
    filename: str | None = Form(default=None),
    content_base64: str | None = Form(default=None),
) -> dict[str, Any]:
    if file is not None:
        data = await file.read()
        name = file.filename or "resume.pdf"
    elif content_base64 and filename:
        data = base64.b64decode(content_base64)
        name = filename
    else:
        raise HTTPException(status_code=400, detail="Resume file is required.")
    if len(data) > 8_000_000:
        raise HTTPException(status_code=400, detail="Resume exceeds 8MB limit.")
    parsed = parse_resume(name, data)
    _state(request)["resumes"][parsed.cv_id] = parsed
    return parsed.model_dump()


@router.post("/v1/resume/parse-json")
async def parse_resume_json(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    filename = str(payload.get("filename") or "resume.pdf")
    content_base64 = str(payload.get("content_base64") or "")
    if not content_base64:
        raise HTTPException(status_code=400, detail="content_base64 is required.")
    data = base64.b64decode(content_base64)
    parsed = parse_resume(filename, data)
    _state(request)["resumes"][parsed.cv_id] = parsed
    return parsed.model_dump()


@router.post("/v1/job/analyze")
def job_analyze(payload: JobAnalyzeRequest) -> dict[str, Any]:
    return analyze_job_description(
        payload.text,
        company_name=payload.company_name,
        job_title=payload.job_title,
        job_reference_id=payload.job_reference_id,
        location=payload.location,
    ).model_dump()


@router.post("/v1/classify")
def classify(request: Request, payload: ClassifyRequest) -> dict[str, Any]:
    classifier = _state(request).get("classifier")
    if classifier is None:
        raise HTTPException(status_code=503, detail="Model is not available.")
    contexts = payload.section_contexts or [""] * len(payload.questions)
    results = classifier.predict_batch(payload.questions, contexts)
    return {
        "results": [
            {
                "question": item.question,
                "category": item.category,
                "raw_category": item.raw_category,
                "confidence": item.confidence,
                "margin": item.margin,
                "abstained": item.abstained,
                "reason": item.reason,
                "top_k": item.top_k,
            }
            for item in results
        ]
    }


@router.post("/v1/resolve")
def resolve(request: Request, payload: ResolveRequest) -> dict[str, Any]:
    services = _state(request)
    profile = services["profiles"].get()
    resume = services["resumes"].get(payload.cv_id) if payload.cv_id else None
    job = analyze_job_description(
        payload.job_text,
        company_name=payload.company_name,
        job_title=payload.job_title,
        job_reference_id=payload.job_reference_id,
        location=payload.location,
    )
    decisions = services["resolver"].resolve_many(
        payload.fields, profile, resume, job, payload.overrides
    )
    feedback = FeedbackService(services["db"])
    sensitive = {"email", "phone_number", "first_name", "last_name", "full_name", "address"}
    for field, decision in zip(payload.fields, decisions, strict=False):
        evidence = " ".join(decision.supporting_evidence)
        if decision.abstained or decision.category in {"unknown", "existing_value", "approved_mapping"}:
            continue
        if "deterministic_rule" not in evidence and "question_intent" not in evidence:
            continue
        stored_answer = "" if decision.category in sensitive else (decision.predicted_answer or "")
        try:
            feedback.record(
                field.question_text,
                decision.category,
                previous_category="",
                verified=True,
                answer=stored_answer,
            )
        except ValueError:
            continue
    return {"job": job.model_dump(), "decisions": [item.model_dump() for item in decisions]}


@router.post("/v1/corrections/save")
def save_correction(request: Request, payload: CorrectionSaveRequest) -> dict[str, str]:
    if payload.persist != "preference":
        return {"status": "session_only"}
    services = _state(request)
    profile = services["profiles"].get()
    category = payload.category
    answer = payload.answer.strip()
    identity = {
        "first_name": "first_name",
        "middle_name": "middle_name",
        "last_name": "last_name",
        "preferred_name": "preferred_name",
        "email": "email",
        "phone_number": "phone",
        "address": "address",
        "city": "city",
        "state": "state",
        "postal_code": "postal_code",
        "country": "country",
    }
    if category in identity and answer:
        setattr(profile.personal, identity[category], answer)
        services["profiles"].save(profile)
    elif category == "employment_responsibilities" and answer:
        target = None
        for record in profile.employment:
            if payload.employment_id and record.id == payload.employment_id:
                target = record
                break
            company = payload.company.strip().lower()
            record_company = record.company.strip().lower()
            if company and record_company and (record_company == company or record_company in company):
                target = record
                break
        if target is None and payload.job_title:
            target = next((record for record in profile.employment if record.job_title.strip().lower() == payload.job_title.strip().lower()), None)
        if target is not None:
            target.preferred_description = answer
            services["profiles"].save(profile)
    elif category in {"non_compete", "non_compete_agreement"} and answer:
        profile.screening.non_compete = answer.lower() if answer.lower() in {"yes", "no", "prefer_not_to_say"} else profile.screening.non_compete
        services["profiles"].save(profile)
    elif category in {"non_solicitation", "non_solicitation_agreement"} and answer:
        profile.screening.non_solicitation = answer.lower() if answer.lower() in {"yes", "no", "prefer_not_to_say"} else profile.screening.non_solicitation
        services["profiles"].save(profile)
    elif category in {"relatives_employed_here", "relatives_at_company"} and answer:
        employer = (payload.company or "").strip()
        normalized = answer.lower() if answer.lower() in {"yes", "no", "prefer_not_to_say"} else ""
        if employer and normalized:
            profile.screening.relatives_by_employer[employer] = normalized  # type: ignore[assignment]
        elif normalized:
            profile.screening.relatives_at_company = normalized  # type: ignore[assignment]
        services["profiles"].save(profile)
    elif category in {"work_authorization", "legally_authorized_to_work"} and answer:
        profile.preferences.work_authorized = answer.lower() if answer.lower() in {"yes", "no", "prefer_not_to_say"} else profile.preferences.work_authorized
        services["profiles"].save(profile)
    elif category in {"visa_sponsorship", "require_sponsorship_now", "require_sponsorship_future"} and answer:
        profile.preferences.sponsorship_required = answer.lower() if answer.lower() in {"yes", "no", "prefer_not_to_say"} else profile.preferences.sponsorship_required
        services["profiles"].save(profile)
    elif payload.question and answer:
        profile.approved_answers.append(
            ApprovedAnswer(question=payload.question, answer=answer, category=category or "custom")
        )
        services["profiles"].save(profile)
    if category and category not in {"unknown", "manual_edit", "existing_value"}:
        try:
            FeedbackService(services["db"]).record(
                payload.question,
                category,
                verified=True,
                answer="" if category in {"email", "phone_number", "first_name", "last_name", "full_name", "address"} else answer,
            )
        except ValueError:
            pass
    return {"status": "saved"}


@router.post("/v1/feedback")
def feedback(request: Request, payload: FeedbackRequest) -> dict[str, str]:
    FeedbackService(_state(request)["db"]).record(
        payload.question,
        payload.category,
        payload.previous_category,
        payload.verified,
        payload.answer,
    )
    return {"status": "stored"}


@router.post("/v1/sessions")
def save_session(request: Request, payload: SessionUpdate) -> dict[str, Any]:
    return _state(request)["sessions"].create(payload.model_dump())


@router.get("/v1/sessions/{session_id}")
def get_session(request: Request, session_id: str) -> dict[str, Any]:
    record = _state(request)["sessions"].get(session_id)
    if not record:
        raise HTTPException(status_code=404, detail="Session not found.")
    return record


@router.get("/v1/history")
def list_history(request: Request) -> dict[str, Any]:
    return {"applications": _state(request)["history"].list()}


@router.post("/v1/history")
def save_history(request: Request, payload: HistoryUpdate) -> dict[str, Any]:
    duplicate = _state(request)["history"].find_duplicate(
        payload.job_url, payload.company_name, payload.job_title
    )
    record = _state(request)["history"].upsert(payload.model_dump())
    return {"application": record, "duplicate": duplicate}


@router.post("/v1/history/duplicate-check")
def duplicate_check(request: Request, payload: HistoryUpdate) -> dict[str, Any]:
    duplicate = _state(request)["history"].find_duplicate(
        payload.job_url, payload.company_name, payload.job_title
    )
    return {"duplicate": duplicate}
