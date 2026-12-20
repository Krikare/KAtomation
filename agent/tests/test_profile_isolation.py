"""Production storage must stay isolated from fixture profiles."""

from __future__ import annotations

from pathlib import Path

from app.config import PRODUCTION_DATA_DIR, assert_test_data_dir, load_config
from app.profile.models import PersonalInfo, UserProfile
from app.profile.service import ProfileService
from app.security.crypto import Encryptor
from app.storage.db import Database
from fastapi.testclient import TestClient


def test_unit_tests_do_not_use_production_data_dir(data_dir: Path) -> None:
    cfg = load_config()
    assert cfg.data_dir == data_dir.resolve()
    assert cfg.data_dir != PRODUCTION_DATA_DIR
    assert cfg.storage_kind == "isolated"
    assert_test_data_dir(cfg.data_dir)


def test_production_profile_rejects_fixture_migration(tmp_path: Path, monkeypatch) -> None:
    production = tmp_path / "production-home"
    production.mkdir()
    monkeypatch.setattr("app.profile.service.is_production_data_dir", lambda path=None: True)
    db = Database(production / "katomation.db", Encryptor())
    service = ProfileService(db)
    service.save(
        UserProfile(
            personal=PersonalInfo(
                first_name="Verified",
                last_name="User",
                email="verified.user@example.com",
                phone="9876543210",
                country="India",
            )
        )
    )
    migrated = service.migrate_extension_profile(
        {
            "personal": {
                "firstName": "Ada",
                "lastName": "Lovelace",
                "email": "ada.lovelace@example.com",
                "phone": "+1 415 555 0199",
            }
        }
    )
    assert migrated.personal.first_name == "Verified"
    assert migrated.personal.phone == "9876543210"
    assert "4155550199" not in migrated.personal.phone.replace(" ", "")


def test_resolve_uses_isolated_verified_phone(client: TestClient) -> None:
    client.put(
        "/v1/profile",
        json={
            "personal": {
                "first_name": "Verified",
                "last_name": "User",
                "email": "verified.user@example.com",
                "phone": "9876543210",
                "phone_country_code": "+91",
                "country": "India",
            },
            "application": {
                "career_status": "fresher",
                "previously_worked_for_employer": "no",
                "former_employee": "no",
                "preferred_job_source": "Company Careers Site",
                "phone_device_type": "Mobile",
                "phone_extension": "",
            },
        },
    ).raise_for_status()
    response = client.post(
        "/v1/resolve",
        json={
            "fields": [
                {"field_id": "phone", "question_text": "Phone Number", "required": True},
                {"field_id": "code", "question_text": "Country Phone Code", "field_type": "select", "available_options": ["India (+91)", "United States (+1)"]},
                {"field_id": "ext", "question_text": "Phone Extension"},
                {"field_id": "device", "question_text": "Phone Device Type", "field_type": "select", "available_options": ["Mobile", "Landline"]},
                {"field_id": "prev", "question_text": "Have you previously worked for this employer?", "field_type": "select", "available_options": ["Yes", "No"]},
                {"field_id": "source", "question_text": "How Did You Hear About Us?", "field_type": "dropdown"},
            ],
            "company_name": "Example Employer",
            "job_title": "Data Analyst",
        },
    )
    assert response.status_code == 200
    decisions = {item["field_id"]: item for item in response.json()["decisions"]}
    assert decisions["phone"]["predicted_answer"] == "9876543210"
    assert decisions["phone"]["category"] == "phone_number"
    assert decisions["ext"]["category"] == "phone_extension"
    assert decisions["ext"]["predicted_answer"] in {"", None}
    assert decisions["ext"]["validation_status"] == "clear_optional"
    assert decisions["code"]["predicted_answer"] == "India (+91)"
    assert decisions["device"]["predicted_answer"] == "Mobile"
    assert decisions["prev"]["predicted_answer"] == "No"
    assert decisions["source"]["predicted_answer"] == "Company Careers Site"
    assert "4155550199" not in str(decisions)
