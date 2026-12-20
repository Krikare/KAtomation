"""Experience, dates, options, negation, and answer resolution tests."""

from __future__ import annotations

from app.profile.models import ApprovedAnswer, EmploymentRecord, PersonalInfo, UserProfile, WorkPreferences
from app.reasoning.experience import merge_intervals, total_months, total_years
from app.reasoning.options import authorization_option, match_option, match_source_option, sponsorship_option
from app.reasoning.resolver import AnswerResolver, FieldInput
from app.ml.inference import QuestionClassifier
from datetime import date


def test_overlapping_employment_not_double_counted() -> None:
    jobs = [
        EmploymentRecord(company="A", job_title="Eng", start_date="2020-01", end_date="2021-12"),
        EmploymentRecord(company="B", job_title="Eng", start_date="2021-06", end_date="2022-06"),
    ]
    months = total_months(jobs)
    # Jan 2020 through Jun 2022 inclusive is 30 months, not 24+13.
    assert months == 30
    assert total_years(jobs) == 2.5


def test_merge_intervals() -> None:
    merged = merge_intervals([(date(2020, 1, 1), date(2020, 6, 1)), (date(2020, 5, 1), date(2020, 8, 1))])
    assert merged == [(date(2020, 1, 1), date(2020, 8, 1))]


def test_dropdown_option_matching() -> None:
    assert match_option("yes", ["Yes", "No"]) == "Yes"
    assert match_option("India", ["United States", "India", "Canada"]) == "India"
    assert match_option("purple", ["Yes", "No"]) is None


def test_sponsorship_negation_and_authorization() -> None:
    options = ["Yes", "No"]
    assert sponsorship_option("no", options, "Will you require sponsorship?") == "No"
    assert sponsorship_option("yes", options, "Will you require sponsorship?") == "Yes"
    assert authorization_option("yes", options, "Are you authorized to work?") == "Yes"
    assert authorization_option("yes", ["I am authorized", "I require sponsorship"], "Work authorization") == "I am authorized"


def test_resolver_does_not_invent_sensitive_facts() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="g1", question_text="Gender", field_type="select", available_options=["Female", "Male", "Prefer not to say"], required=False),
        profile,
    )
    # Default disclosure preference is prefer_not_to_say, never inferred from the name.
    assert decision.predicted_answer in {None, "Prefer not to say"}
    if decision.predicted_answer:
        assert decision.predicted_answer == "Prefer not to say"


def test_resolver_fills_verified_first_name() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(FieldInput(field_id="f1", question_text="First name", required=True), profile)
    assert decision.predicted_answer == "Ada"
    assert decision.requires_user_input is False


def test_resolver_preserves_portal_populated_values() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="f1", question_text="First name", required=True, current_value="Augusta"),
        profile,
    )
    assert decision.predicted_answer == "Augusta"
    assert decision.source == "existing_value"
    assert decision.requires_user_input is False


def test_source_option_aliases_include_careers_website() -> None:
    assert match_source_option("Company Careers Site", ["LinkedIn", "Careers Website", "Other"]) == "Careers Website"
    assert match_source_option("Company Careers Site", ["Corporate Careers Site", "Indeed"]) == "Corporate Careers Site"


def test_fresher_previous_employment_resolves_to_no() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
    )
    profile.application.career_status = "fresher"
    profile.application.previously_worked_for_employer = "no"
    profile.application.former_employee = "no"
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(
            field_id="prev",
            question_text="Have you previously worked for this company?",
            field_type="radio",
            available_options=["Yes", "No"],
            required=True,
        ),
        profile,
        job=None,
    )
    assert decision.predicted_answer == "No"


def test_match_option_respects_yes_no_word_boundaries() -> None:
    assert match_option("no", ["None", "No, I am not", "Yes"]) == "No, I am not"
    assert match_option("no", ["North America", "South America"]) is None
    assert match_option("yes", ["Yesterday", "Yes, I agree"]) == "Yes, I agree"


def test_approved_match_ignores_short_keywords() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
        approved_answers=[
            ApprovedAnswer(question="Will you require sponsorship?", answer="No", category="sponsorship", keywords=["no"]),
        ],
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="unknown_q", question_text="Do you know Rust?", required=False),
        profile,
    )
    assert decision.source != "approved_answer"
    assert decision.abstained is True
