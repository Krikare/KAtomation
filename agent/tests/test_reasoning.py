"""Experience, dates, options, negation, and answer resolution tests."""

from __future__ import annotations

from app.profile.models import ApprovedAnswer, EducationRecord, EmploymentRecord, PersonalInfo, UserProfile, WorkPreferences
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
        FieldInput(field_id="f1", question_text="First name", required=True, current_value="Ada"),
        profile,
    )
    assert decision.predicted_answer == "Ada"
    assert decision.source == "existing_value"
    assert decision.requires_user_input is False


def test_source_and_device_survive_first_name_section_context() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Peddala", email="ada@example.com"))
    profile.application.preferred_job_source = "Company Careers Site"
    profile.application.phone_device_type = "Mobile"
    profile.application.previously_worked_for_employer = "no"
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="source", question_text="How Did You Hear About Us?*", current_value="", field_type="dropdown", section_context="First Name*"),
            FieldInput(
                field_id="prev",
                question_text="Have you previously been employed by Proofpoint?*",
                current_value="",
                field_type="radio",
                available_options=["Yes", "No"],
                section_context="First Name*",
            ),
            FieldInput(field_id="device", question_text="Phone Device Type*", current_value="Select One", field_type="dropdown", section_context="First Name*"),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["source"].category == "how_did_you_hear"
    assert by_id["source"].predicted_answer == "Company Careers Site"
    assert by_id["prev"].predicted_answer == "No"
    assert by_id["device"].predicted_answer == "Mobile"


def test_incorrect_prefilled_family_name_is_corrected() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Peddala", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="last", question_text="Family Name", required=True, current_value="PSK"),
        profile,
    )
    assert decision.predicted_answer == "Peddala"
    assert decision.source != "existing_value"


def test_manual_edit_is_not_overwritten() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Peddala", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="last", question_text="Family Name", required=True, current_value="Custom", manual_edit=True),
        profile,
    )
    assert decision.predicted_answer == "Custom"
    assert decision.source == "manual_edit"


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


def test_invalid_portal_email_is_replaced_with_verified_profile_email() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(
            field_id="email",
            question_text="Email",
            current_value="not-an-email",
            required=True,
        ),
        profile,
    )
    assert decision.predicted_answer == "ada@example.com"
    assert decision.source != "existing_value"


def test_verified_email_overrides_invalid_parsed_email() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="email", question_text="Email", current_value="not-an-email", required=True),
        profile,
    )
    assert decision.predicted_answer == "ada@example.com"


def test_family_name_capitalization_uses_verified_profile() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(field_id="last", question_text="Family Name", current_value="LOVELACE", required=True),
        profile,
    )
    assert decision.predicted_answer == "Lovelace"


def test_proofpoint_previous_employment_resolves_to_no() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    profile.application.career_status = "fresher"
    profile.application.previously_worked_for_employer = "no"
    profile.application.former_employee = "no"
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(
            field_id="prev",
            question_text=(
                "Have you previously been employed by Proofpoint? "
                "CURRENT EMPLOYEES: Please apply via your internal Workday account instead."
            ),
            field_type="radio",
            available_options=["Yes", "No"],
            required=True,
        ),
        profile,
    )
    assert decision.category == "previously_employed_here"
    assert decision.predicted_answer == "No"


def test_resolve_stores_verified_question_category_correction(client) -> None:
    response = client.post(
        "/v1/resolve",
        json={
            "fields": [
                {
                    "field_id": "prev",
                    "question_text": (
                        "Have you previously been employed by Proofpoint? "
                        "CURRENT EMPLOYEES: Please apply via your internal Workday account instead."
                    ),
                    "field_type": "radio",
                    "available_options": ["Yes", "No"],
                    "required": True,
                }
            ],
            "company_name": "Proofpoint",
        },
    )
    assert response.status_code == 200
    decision = response.json()["decisions"][0]
    assert decision["category"] == "previously_employed_here"
    stored = client.post(
        "/v1/feedback",
        json={
            "question": (
                "Have you previously been employed by Proofpoint? "
                "CURRENT EMPLOYEES: Please apply via your internal Workday account instead."
            ),
            "category": "previously_employed_here",
            "verified": True,
            "answer": "No",
        },
    )
    assert stored.status_code == 200


def test_preferred_role_description_replaces_parser_text() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
        employment=[
            EmploymentRecord(
                id="emp_1",
                company="Northwind Labs",
                job_title="Software Engineer",
                employment_type="full_time",
                start_date="2021-01",
                responsibilities="Parser text about unrelated work.",
                preferred_description="Developed verified Python services.",
            ),
            EmploymentRecord(
                id="emp_2",
                company="Analytical Engines",
                job_title="Research Intern",
                employment_type="internship",
                start_date="2020-01",
                preferred_description="Assisted with verified research experiments.",
            ),
        ],
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="c1", question_text="Company", current_value="Northwind Labs", section_context="Work Experience 1"),
            FieldInput(field_id="t1", question_text="Job Title", current_value="Software Engineer", section_context="Work Experience 1"),
            FieldInput(
                field_id="d1",
                question_text="Role Description",
                current_value="Parser text about unrelated work.",
                section_context="Work Experience 1",
            ),
            FieldInput(field_id="c2", question_text="Company", current_value="Analytical Engines", section_context="Work Experience 2"),
            FieldInput(field_id="t2", question_text="Job Title", current_value="Research Intern", section_context="Work Experience 2"),
            FieldInput(
                field_id="d2",
                question_text="Role Description",
                current_value="Parser text for the intern role.",
                section_context="Work Experience 2",
            ),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["d1"].predicted_answer == "Developed verified Python services."
    assert by_id["d2"].predicted_answer == "Assisted with verified research experiments."
    assert by_id["d1"].predicted_answer != by_id["d2"].predicted_answer
    assert by_id["c1"].predicted_answer in {None, "Northwind Labs"}
    assert by_id["c2"].predicted_answer in {None, "Analytical Engines"}


def test_manual_role_description_is_preserved() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
        employment=[
            EmploymentRecord(
                id="emp_1",
                company="Northwind Labs",
                job_title="Software Engineer",
                preferred_description="Developed verified Python services.",
            )
        ],
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="c1", question_text="Company", current_value="Northwind Labs", section_context="Work Experience 1"),
            FieldInput(
                field_id="d1",
                question_text="Role Description",
                current_value="User typed a session-only description.",
                section_context="Work Experience 1",
                manual_edit=True,
            ),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["d1"].predicted_answer == "User typed a session-only description."
    assert by_id["d1"].source == "manual_edit"


def test_employment_records_are_not_reused_across_sections() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
        employment=[
            EmploymentRecord(
                id="emp_1",
                company="Northwind Labs",
                job_title="Software Engineer",
                preferred_description="Developed verified Python services.",
            ),
            EmploymentRecord(
                id="emp_2",
                company="Analytical Engines",
                job_title="Research Intern",
                employment_type="internship",
                preferred_description="Assisted with verified research experiments.",
            ),
        ],
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="c1", question_text="Company", current_value="Northwind Labs", section_context="Work Experience 1"),
            FieldInput(field_id="t1", question_text="Job Title", current_value="Software Engineer", section_context="Work Experience 1"),
            FieldInput(field_id="d1", question_text="Role Description", current_value="Parser one", section_context="Work Experience 1"),
            FieldInput(field_id="c2", question_text="Company", current_value="Northwind Labs", section_context="Work Experience 2"),
            FieldInput(field_id="t2", question_text="Job Title", current_value="Software Engineer", section_context="Work Experience 2"),
            FieldInput(field_id="d2", question_text="Role Description", current_value="Parser two", section_context="Work Experience 2"),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["d1"].predicted_answer == "Developed verified Python services."
    assert by_id["d2"].predicted_answer == "Parser two"
    assert by_id["c2"].predicted_answer == "Northwind Labs"


def test_education_records_are_reconciled() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"),
        education=[
            EducationRecord(
                id="edu_1",
                institution="University of London",
                degree="BSc",
                specialization="Computer Science",
                start_date="2018",
                graduation_year="2021",
                cgpa="3.9",
            )
        ],
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="school", question_text="School or University", current_value="Wrong School", section_context="Education 1"),
            FieldInput(field_id="degree", question_text="Degree", current_value="BA", section_context="Education 1"),
            FieldInput(field_id="major", question_text="Field of Study", current_value="History", section_context="Education 1"),
            FieldInput(field_id="gpa", question_text="GPA", current_value="2.0", section_context="Education 1"),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["school"].predicted_answer == "University of London"
    assert by_id["degree"].predicted_answer == "BSc"
    assert by_id["major"].predicted_answer == "Computer Science"
    assert by_id["gpa"].predicted_answer == "3.9"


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
