"""ML dataset, training artifact, inference, and abstention tests."""

from __future__ import annotations

from pathlib import Path

from app.ml.categories import CATEGORIES, UNKNOWN_LABEL
from app.ml.dataset import detect_duplicates, load_jsonl, validate_rows
from app.ml.inference import QuestionClassifier
from app.ml.loader import model_available
from app.ml.normalize import normalize_text
from app.config import REPO_ROOT


def test_normalize_text_strips_required_markers() -> None:
    assert normalize_text("First Name *") == "first name"
    assert "required" not in normalize_text("Email (required)")


def test_dataset_integrity() -> None:
    train = load_jsonl(REPO_ROOT / "datasets" / "training" / "questions.jsonl")
    validate_rows(train)
    assert len(train) >= 2000
    labels = {row["label"] for row in train}
    assert len(labels) >= 100
    assert UNKNOWN_LABEL in labels
    assert not detect_duplicates(train)
    for category in ("first_name", "visa_sponsorship", "work_authorization", "unknown"):
        assert category in CATEGORIES


def test_model_artifact_exists_and_loads() -> None:
    assert model_available()
    clf = QuestionClassifier.load()
    result = clf.predict_one("First name")
    assert result.category == "first_name"
    assert result.abstained is False


def test_similar_question_disambiguation() -> None:
    clf = QuestionClassifier.load()
    auth = clf.predict_one("Are you authorized to work in this country?")
    sponsor = clf.predict_one("Will you require visa sponsorship?")
    assert auth.category in {"work_authorization", "legally_authorized_to_work"}
    assert sponsor.category in {"visa_sponsorship", "require_sponsorship_now", "require_sponsorship_future"}
    assert auth.category != sponsor.category


def test_unknown_question_rejection() -> None:
    clf = QuestionClassifier.load()
    result = clf.predict_one("What is the airspeed velocity of an unladen swallow?")
    assert result.abstained or result.category == UNKNOWN_LABEL


def test_proofpoint_previous_employment_intent_maps_deterministically() -> None:
    from app.ml.intent import extract_question_intent
    from app.ml.rules import match_rule

    question = (
        "Have you previously been employed by Proofpoint? "
        "CURRENT EMPLOYEES: Please apply via your internal Workday account instead."
    )
    assert extract_question_intent(question) == "Have you previously been employed by Proofpoint?"
    assert match_rule(question) == "previously_employed_here"
    clf = QuestionClassifier.load()
    result = clf.predict_one(question)
    assert result.category == "previously_employed_here"
    assert result.abstained is False
    assert result.reason == "deterministic_rule"


def test_question_label_wins_over_polluted_first_name_section() -> None:
    from app.ml.rules import match_rule

    assert match_rule("How Did You Hear About Us?*", "First Name*") == "how_did_you_hear"
    assert match_rule("Phone Device Type*", "First Name*") == "phone_device_type"
    assert (
        match_rule(
            "Have you previously been employed by Proofpoint?* CURRENT EMPLOYEES: Please apply via your internal Workday account instead.",
            "First Name*",
        )
        == "previously_employed_here"
    )


def test_location_rules_keep_residence_and_employment_apart() -> None:
    from app.ml.rules import match_rule

    assert match_rule("City", "My Information") == "city"
    assert match_rule("Location", "Work Experience 1 | Northwind Labs | workExperience-1") == "employment_location"
    assert match_rule("Location", "Education 1 | education-1") == "education_location"
    assert match_rule("Preferred Location") == "preferred_location"
    assert match_rule("URL", "Websites") == "portfolio_url"
    assert match_rule("LinkedIn", "Websites") == "linkedin_url"
    assert match_rule("Are you currently bound by a non-compete or non-solicitation agreement?") == "non_compete_agreement"
    assert match_rule("Are you eligible to work in the position's country?") == "work_authorization"
    assert match_rule("Will you now or in the future require visa sponsorship?") in {
        "visa_sponsorship",
        "require_sponsorship_now",
        "require_sponsorship_future",
    }
    assert match_rule("Do you have any relatives or a partner employed by Proofpoint?") == "relatives_at_company"
    assert match_rule("Are you eligible to work in the country in which this position is located?") == "work_authorization"
    assert match_rule("Were you referred by an employee?") == "employee_referral"
    assert match_rule("I agree to the Proofpoint privacy policy version 2026-01") == "consent_privacy"


def test_section_context_name_disambiguation() -> None:
    clf = QuestionClassifier.load()
    edu = clf.predict_one("Name", "Education")
    emp = clf.predict_one("Name", "Employment")
    assert edu.category in {"university", "college"}
    assert emp.category in {"current_company", "previous_company"}
