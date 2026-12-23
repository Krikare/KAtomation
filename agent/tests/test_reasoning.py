"""Experience, dates, options, negation, and answer resolution tests."""

from __future__ import annotations

from app.profile.models import (
    ApprovedAnswer,
    EducationRecord,
    EmploymentRecord,
    PersonalInfo,
    ProfessionalLinks,
    ScreeningPreferences,
    UserProfile,
    WorkPreferences,
)
from app.knowledge.job_analysis import JobAnalysis
from app.reasoning.dates import detect_date_format, format_date, parse_partial_date
from app.reasoning.experience import merge_intervals, total_months, total_years
from app.reasoning.options import (
    authorization_option,
    match_degree_option,
    match_option,
    match_source_option,
    sponsorship_option,
)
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


def test_degree_matching_prefers_btech_over_bachelor_of_science() -> None:
    options = [
        "Bachelor of Science (BS)",
        "Bachelor of Arts (BA)",
        "B.Tech",
        "Bachelor of Technology",
        "Bachelor of Engineering",
        "BE",
        "Bachelor's Degree",
    ]
    assert match_degree_option("B.Tech", options) == "B.Tech"
    assert match_degree_option("BTech", options) == "B.Tech"
    assert match_degree_option("Bachelor of Technology", options) == "Bachelor of Technology"
    assert match_degree_option("Bachelor of Technology", [opt for opt in options if opt != "Bachelor of Technology"]) == "B.Tech"
    assert match_degree_option("B.Tech", [opt for opt in options if opt != "B.Tech"]) == "Bachelor of Technology"
    assert match_degree_option("B.Tech", ["Bachelor of Science (BS)", "Bachelor of Engineering", "Bachelor's Degree"]) == "Bachelor of Engineering"
    assert match_degree_option("B.Tech", ["Bachelor of Science (BS)", "Bachelor's Degree"]) == "Bachelor's Degree"
    assert match_degree_option("B.Tech", ["Bachelor of Science (BS)", "Bachelor of Arts (BA)"]) is None
    assert match_option("B.Tech", ["Bachelor of Science (BS)", "Bachelor of Technology"]) != "Bachelor of Science (BS)"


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
    assert match_source_option("Company Careers Site", ["Career Fair", "Proofpoint Career Page", "LinkedIn"]) == "Proofpoint Career Page"
    assert match_source_option("Company Careers Site", ["Career Fair", "Job Fair"]) is None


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


def test_experience_location_description_and_degree_are_reconciled() -> None:
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    profile = UserProfile(
        personal=PersonalInfo(
            first_name="Ada",
            last_name="Lovelace",
            email="ada@example.com",
            city="Kurnool",
            country="India",
            current_location="Kurnool",
        ),
        employment=[
            EmploymentRecord(
                id="emp_1",
                company="Northwind Labs",
                job_title="Software Intern",
                employment_type="internship",
                start_date="2024-01",
                end_date="2024-06",
                location="Hyderabad, Telangana, India",
                resume_description="Parser generated internship summary.",
                preferred_description=preferred,
            )
        ],
        education=[
            EducationRecord(
                id="edu_1",
                institution="RGUKT Basar",
                degree="B.Tech",
                specialization="Computer Science",
                start_date="2020",
                end_date="2024",
                graduation_year="2024",
                graduation_status="Graduated",
                cgpa="8.6",
                country="India",
            )
        ],
        links=ProfessionalLinks(portfolio_url="https://portfolio.example/ada"),
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decisions = resolver.resolve_many(
        [
            FieldInput(field_id="city", question_text="City", current_value="Kurnool", section_context="My Information"),
            FieldInput(
                field_id="location",
                question_text="Location",
                current_value="Kurnool",
                section_context="Work Experience 1 | Northwind Labs | Software Intern | workExperience-1",
            ),
            FieldInput(
                field_id="description",
                question_text="Role Description",
                current_value="Parser generated internship summary.",
                section_context="Work Experience 1 | Northwind Labs | Software Intern | workExperience-1",
            ),
            FieldInput(
                field_id="degree",
                question_text="Degree",
                field_type="select",
                current_value="Bachelor of Science (BS)",
                available_options=[
                    "Bachelor of Science (BS)",
                    "B.Tech",
                    "Bachelor of Technology",
                    "Bachelor of Engineering",
                    "Bachelor's Degree",
                ],
                section_context="Education 1 | Wrong School | education-1",
            ),
            FieldInput(
                field_id="major",
                question_text="Field of Study",
                field_type="select",
                current_value="History",
                available_options=["History", "Computer Science", "Electronics"],
                section_context="Education 1 | Wrong School | education-1",
            ),
            FieldInput(
                field_id="website",
                question_text="URL",
                current_value="",
                section_context="Websites",
            ),
        ],
        profile,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["city"].predicted_answer == "Kurnool"
    assert by_id["location"].predicted_answer == "Hyderabad, Telangana, India"
    assert by_id["location"].category == "employment_location"
    assert by_id["description"].predicted_answer == preferred
    assert by_id["degree"].predicted_answer == "B.Tech"
    assert by_id["major"].predicted_answer == "Computer Science"
    assert by_id["website"].predicted_answer == "https://portfolio.example/ada"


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


def test_month_year_dates_use_mm_yyyy_and_do_not_invent_today() -> None:
    parsed = parse_partial_date("2025-05")
    assert parsed is not None
    assert format_date(parsed, detect_date_format("From", "text")) == "05/2025"
    assert parse_partial_date("Present") is None


def test_screening_questions_use_verified_country_and_employer_answers() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com", city="Kurnool", country="India"),
        preferences=WorkPreferences(work_authorized="yes", sponsorship_required="no"),
        screening=ScreeningPreferences(
            non_compete="no",
            non_solicitation="no",
            work_authorization_by_country={"United States": "yes"},
            sponsorship_by_country={"United States": "no"},
            relatives_by_employer={"Proofpoint": "no"},
        ),
        application={"career_status": "fresher"},
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    job = JobAnalysis(company_name="Proofpoint", job_title="AI Research Intern", location="United States")
    decisions = resolver.resolve_many(
        [
            FieldInput(
                field_id="noncompete",
                question_text="Are you currently bound by a non-compete or non-solicitation agreement?",
                field_type="dropdown",
                current_value="Select One",
                available_options=["Yes", "No"],
                required=True,
            ),
            FieldInput(
                field_id="auth",
                question_text="Are you eligible to work in the position's country?",
                field_type="dropdown",
                current_value="Select One",
                available_options=["Yes", "No"],
                required=True,
            ),
            FieldInput(
                field_id="sponsor",
                question_text="Will you now or in the future require visa sponsorship?",
                field_type="dropdown",
                current_value="Select One",
                available_options=["Yes", "No"],
                required=True,
            ),
            FieldInput(
                field_id="relatives",
                question_text="Do you have any relatives or a partner employed by Proofpoint?",
                field_type="dropdown",
                current_value="Select One",
                available_options=["Yes", "No"],
                required=True,
            ),
        ],
        profile,
        job=job,
    )
    by_id = {item.field_id: item for item in decisions}
    assert by_id["noncompete"].predicted_answer == "No"
    assert by_id["auth"].predicted_answer == "Yes"
    assert by_id["sponsor"].predicted_answer == "No"
    assert by_id["relatives"].predicted_answer == "No"


def test_india_eligibility_uses_india_authorization_not_another_country() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com", city="Kurnool", country="India"),
        preferences=WorkPreferences(work_authorized="yes", sponsorship_required="no"),
        screening=ScreeningPreferences(
            non_compete="no",
            work_authorization_by_country={"India": "yes", "United States": "no"},
            sponsorship_by_country={"India": "no", "United States": "yes"},
            relatives_by_employer={"Proofpoint": "no"},
        ),
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    job = JobAnalysis(company_name="Proofpoint", job_title="AI Research Intern", location="Hyderabad, Telangana, India")
    auth = resolver.resolve_field(
        FieldInput(
            field_id="auth",
            question_text="Are you eligible to work in the country in which this position is located?",
            field_type="dropdown",
            current_value="No",
            available_options=["Yes", "No"],
            required=True,
        ),
        profile,
        job=job,
    )
    sponsor = resolver.resolve_field(
        FieldInput(
            field_id="sponsor",
            question_text="Will you now or in the future require visa sponsorship?",
            field_type="dropdown",
            current_value="Select One",
            available_options=["Yes", "No"],
            required=True,
        ),
        profile,
        job=job,
    )
    us_job = JobAnalysis(company_name="Proofpoint", location="United States")
    us_auth = resolver.resolve_field(
        FieldInput(
            field_id="auth-us",
            question_text="Are you eligible to work in the country in which this position is located?",
            field_type="dropdown",
            available_options=["Yes", "No"],
            required=True,
        ),
        profile,
        job=us_job,
    )
    assert auth.predicted_answer == "Yes"
    assert sponsor.predicted_answer == "No"
    assert us_auth.predicted_answer == "No"


def test_unauthorized_privacy_consent_requires_user() -> None:
    profile = UserProfile(personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com"))
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(
            field_id="privacy",
            question_text="I agree to the Proofpoint privacy policy version 2026-01",
            field_type="checkbox",
            required=True,
            current_value="",
        ),
        profile,
        job=JobAnalysis(company_name="Proofpoint"),
    )
    assert decision.abstained is True
    assert decision.requires_user_input is True


def test_unknown_screening_answers_are_not_inferred() -> None:
    profile = UserProfile(
        personal=PersonalInfo(first_name="Ada", last_name="Lovelace", email="ada@example.com", country="India"),
        application={"career_status": "fresher"},
    )
    resolver = AnswerResolver(QuestionClassifier.load())
    decision = resolver.resolve_field(
        FieldInput(
            field_id="relatives",
            question_text="Do you have any relatives or a partner employed by Proofpoint?",
            required=True,
            current_value="Select One",
            available_options=["Yes", "No"],
        ),
        profile,
        job=JobAnalysis(company_name="Proofpoint"),
    )
    assert decision.abstained is True
    assert decision.requires_user_input is True
    assert decision.predicted_answer in {None, ""}
