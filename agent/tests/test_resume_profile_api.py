"""Resume parsing, profile persistence, auth, and history tests."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from app.resume.parser import parse_resume


def _sample_docx(path: Path) -> bytes:
    from docx import Document

    doc = Document()
    doc.add_paragraph("Ada Lovelace")
    doc.add_paragraph("ada@example.com | +1 555 0100")
    doc.add_paragraph("https://www.linkedin.com/in/adalovelace")
    doc.add_paragraph("Summary")
    doc.add_paragraph("Software engineer with Python and SQL experience.")
    doc.add_paragraph("Experience")
    doc.add_paragraph("Analytical Engine Ltd")
    doc.add_paragraph("Software Engineer")
    doc.add_paragraph("Jan 2020 - Present")
    doc.add_paragraph("Built Python services.")
    doc.add_paragraph("Education")
    doc.add_paragraph("University of London")
    doc.add_paragraph("BSc Computer Science 2019")
    doc.add_paragraph("Skills")
    doc.add_paragraph("Python, SQL, FastAPI")
    buf = BytesIO()
    doc.save(buf)
    data = buf.getvalue()
    path.write_bytes(data)
    return data


def test_pdf_resume_extraction() -> None:
    pdf = Path(__file__).resolve().parents[2] / "fixtures" / "cv" / "ada_lovelace.pdf"
    parsed = parse_resume("ada_lovelace.pdf", pdf.read_bytes())
    assert parsed.email == "ada.lovelace@example.com"
    assert parsed.first_name == "Ada"
    assert parsed.employment
    assert parsed.employment[0].company == "Northwind Labs"
    assert parsed.employment[0].job_title == "Software Engineer"
    assert parsed.employment[0].currently_working is True
    assert "2021" in parsed.employment[0].start_date
    assert parsed.education
    assert parsed.education[0].institution == "University of London"


def test_resume_extraction(tmp_path: Path) -> None:
    data = _sample_docx(tmp_path / "cv.docx")
    parsed = parse_resume("cv.docx", data)
    assert parsed.email == "ada@example.com"
    assert "python" in parsed.skills
    assert parsed.links.get("linkedin_url", "").startswith("https://www.linkedin.com/")


def test_profile_roundtrip(client: TestClient) -> None:
    payload = {
        "personal": {"first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.com"},
        "preferences": {"work_authorized": "yes", "sponsorship_required": "no"},
        "automation": {"automatic_application": True, "automatic_submission": True},
    }
    saved = client.put("/v1/profile", json=payload)
    assert saved.status_code == 200
    loaded = client.get("/v1/profile")
    assert loaded.json()["personal"]["first_name"] == "Ada"
    exported = client.get("/v1/profile/export")
    assert exported.json()["personal"]["email"] == "ada@example.com"


def test_pairing_rejects_webpage_origin(data_dir: Path) -> None:
    app = create_app()
    bare = TestClient(app)
    denied = bare.get("/v1/pair", headers={"Origin": "http://127.0.0.1:8766"})
    assert denied.status_code == 403
    allowed = bare.get("/v1/pair")
    assert allowed.status_code == 200
    assert allowed.json()["token"]


def test_backend_auth_required(data_dir: Path) -> None:
    app = create_app()
    bare = TestClient(app)
    denied = bare.get("/v1/profile")
    assert denied.status_code == 401
    health = bare.get("/health")
    assert health.status_code == 200


def test_history_unconfirmed_without_confirmation(client: TestClient) -> None:
    response = client.post(
        "/v1/history",
        json={
            "company_name": "Acme",
            "job_title": "Engineer",
            "job_url": "http://127.0.0.1/jobs/1",
            "status": "SUBMITTED",
            "confirmation": "",
        },
    )
    assert response.status_code == 200
    assert response.json()["application"]["status"] == "UNCONFIRMED"


def test_preferred_role_description_roundtrip(client: TestClient) -> None:
    payload = {
        "personal": {"first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.com"},
        "employment": [
            {
                "id": "emp_1",
                "company": "Northwind Labs",
                "job_title": "Software Engineer",
                "employment_type": "full_time",
                "responsibilities": "Parser text",
                "resume_description": "Parser text",
                "preferred_description": "Developed verified Python services.",
                "location": "London",
            }
        ],
        "education": [
            {
                "id": "edu_1",
                "institution": "University of London",
                "degree": "BSc",
                "graduation_status": "Graduated",
                "cgpa": "3.9",
            }
        ],
    }
    saved = client.put("/v1/profile", json=payload)
    assert saved.status_code == 200
    loaded = client.get("/v1/profile").json()
    assert loaded["employment"][0]["preferred_description"] == "Developed verified Python services."
    assert loaded["education"][0]["graduation_status"] == "Graduated"


def test_save_correction_updates_preferred_description_without_training_personal_answers(client: TestClient) -> None:
    client.put(
        "/v1/profile",
        json={
            "personal": {"first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.com"},
            "employment": [
                {
                    "id": "emp_1",
                    "company": "Northwind Labs",
                    "job_title": "Software Engineer",
                    "preferred_description": "",
                }
            ],
        },
    )
    saved = client.post(
        "/v1/corrections/save",
        json={
            "question": "Role Description",
            "category": "employment_responsibilities",
            "answer": "Developed verified Python services.",
            "persist": "preference",
            "company": "Work Experience 1 | Northwind Labs",
        },
    )
    assert saved.status_code == 200
    profile = client.get("/v1/profile").json()
    assert profile["employment"][0]["preferred_description"] == "Developed verified Python services."
    identity = client.post(
        "/v1/corrections/save",
        json={
            "question": "Family Name",
            "category": "last_name",
            "answer": "Peddala",
            "persist": "preference",
        },
    )
    assert identity.status_code == 200
    assert client.get("/v1/profile").json()["personal"]["last_name"] == "Peddala"


def test_authorize_consent_does_not_replace_profile(client: TestClient) -> None:
    payload = {
        "personal": {"first_name": "Ada", "last_name": "Lovelace", "email": "ada@example.com"},
        "employment": [{"company": "Northwind Labs", "job_title": "Software Intern"}],
        "education": [{"institution": "RGUKT Basar", "degree": "B.Tech"}],
        "automation": {"automatic_application": True, "automatic_submission": False},
    }
    client.put("/v1/profile", json=payload)
    saved = client.post(
        "/v1/profile/consents",
        json={
            "employer": "Proofpoint",
            "consent_type": "terms",
            "policy_version": "2026-01",
            "authorized": True,
            "confirmed_read": True,
        },
    )
    assert saved.status_code == 200
    profile = client.get("/v1/profile").json()
    assert profile["personal"]["first_name"] == "Ada"
    assert len(profile["employment"]) == 1
    assert profile["employment"][0]["company"] == "Northwind Labs"
    assert any(item["consent_type"] == "terms" and item["policy_version"] == "2026-01" for item in profile["policy_consents"])
    assert profile["automation"]["automatic_submission"] is False


def test_duplicate_detection(client: TestClient) -> None:
    body = {
        "company_name": "Acme",
        "job_title": "Engineer",
        "job_url": "http://127.0.0.1/jobs/dup",
        "status": "SUBMITTED",
        "confirmation": "Application submitted REF-1",
    }
    client.post("/v1/history", json=body)
    again = client.post("/v1/history/duplicate-check", json=body)
    assert again.json()["duplicate"] is not None
