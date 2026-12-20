"""High-precision deterministic question mappings used before the ML model."""

from __future__ import annotations

import re

from app.ml.normalize import normalize_text

RULES: list[tuple[str, re.Pattern[str]]] = [
    ("emergency_contact_phone", re.compile(r"emergency.{0,20}(phone|mobile|number)|ice contact phone")),
    ("emergency_contact_name", re.compile(r"emergency contact( name)?$|next of kin name")),
    ("gpa_scale", re.compile(r"gpa scale|cgpa scale|grading scale|gpa denominator|scale used for gpa")),
    ("cgpa", re.compile(r"\b(cgpa|gpa)\b")),
    ("honors", re.compile(r"\bhonou?rs\b")),
    ("salary_negotiable", re.compile(r"salary.{0,20}negotia|compensation.{0,20}negotia|pay.{0,12}negotia")),
    ("notice_period_negotiable", re.compile(r"notice.{0,20}negotia")),
    ("relevant_work_experience", re.compile(r"relevant (work )?experience|experience related to this|experience in this field|years of experience relevant")),
    ("total_work_experience", re.compile(r"total (work |professional )?experience|total years of experience|overall experience|years of (work |professional )?experience")),
    ("legally_authorized_to_work", re.compile(r"legally authori[sz]ed to work|legal authori[sz]ation to work")),
    ("work_authorization", re.compile(r"authori[sz]ed to work|right to work|work authori[sz]ation")),
    ("require_sponsorship_now", re.compile(r"(currently|now|presently|at present).{0,30}sponsor|sponsor.{0,30}(now|currently|present)")),
    ("require_sponsorship_future", re.compile(r"(future|later).{0,30}sponsor|sponsor.{0,30}(future|later)")),
    ("visa_sponsorship", re.compile(r"visa sponsorship|require sponsorship|need sponsorship")),
    ("first_name", re.compile(r"^(legal\s+)?(first|given|fore)\s*name$|^(first|given)\s*name\b|forename")),
    ("middle_name", re.compile(r"^middle(\s+name|\s+initial)?$|^m\.?i\.?$")),
    ("last_name", re.compile(r"^(legal\s+)?(last|family)\s*name$|^surname$")),
    ("preferred_name", re.compile(r"preferred\s+name|nickname|name you go by")),
    ("full_name", re.compile(r"^(full|complete|legal)\s+name$|^your name$")),
    ("email", re.compile(r"^(primary\s+)?e-?mail(\s+address)?$")),
    ("phone_extension", re.compile(r"(phone|telephone|mobile|tel).{0,12}(ext|extension)|^(ext|extension)$|extension number")),
    ("phone_device_type", re.compile(r"(phone|telephone|mobile).{0,16}(device|type)|device type|phone type")),
    ("phone_country_code", re.compile(r"(phone|dial(ing)?|country|calling)\s*(country\s*)?code|isd code|country phone code")),
    ("phone_number", re.compile(r"^(phone|mobile|cell|telephone)(\s+number)?$|^contact number$")),
    ("how_did_you_hear", re.compile(r"how did you hear|how did you learn|source of (this )?application|job posting source|recruiting source|where did you (find|see|hear)")),
    ("previously_employed_here", re.compile(r"previously (worked|employed)|former employee|worked (for|at) (us|this company|this employer)|worked for us before|prior employee|rehire|directly for this employer")),
    ("address_line_2", re.compile(r"address\s*(line)?\s*2|apartment|suite|unit number")),
    ("address", re.compile(r"^(street\s+)?address(\s+line\s*1)?$|mailing address|home address")),
    ("city", re.compile(r"^(city|town)(\s+of residence)?$")),
    ("state", re.compile(r"^(state|province)(\s*/\s*province)?$")),
    ("country", re.compile(r"^country(\s+of residence)?$")),
    ("postal_code", re.compile(r"postal\s*code|zip(\s*code)?|pin\s*code|postcode")),
    ("linkedin_url", re.compile(r"linkedin")),
    ("github_username", re.compile(r"github\s+(user\s*)?name|github handle")),
    ("github_url", re.compile(r"github")),
    ("portfolio_url", re.compile(r"portfolio")),
    ("personal_website", re.compile(r"personal\s+(web)?site|homepage")),
    ("cover_letter_upload", re.compile(r"upload.*cover letter|cover letter (file|upload|attachment)")),
    ("cover_letter", re.compile(r"^cover letter$|paste.*cover letter|motivation letter")),
    ("resume_upload", re.compile(r"^(resume|cv|curriculum vitae)(/cv)?$|upload (your )?(resume|cv)")),
    ("notice_period", re.compile(r"notice period")),
    ("expected_salary", re.compile(r"expected salary|salary expectation|desired salary|expected ctc")),
    ("current_salary", re.compile(r"current salary|present salary|current ctc")),
    ("college", re.compile(r"\bcollege\b")),
    ("university", re.compile(r"\buniversity\b|name of (the )?institution")),
    ("degree", re.compile(r"^degree|degree name|academic degree|academic credential")),
    ("specialization", re.compile(r"speciali[sz]ation|^major$|field of study")),
    ("graduation_year", re.compile(r"graduation year|year of graduation|year graduated")),
    ("gender", re.compile(r"^gender$|gender identity|voluntary gender")),
    ("disability_status", re.compile(r"disability status|have a disability|disability self")),
    ("veteran_status", re.compile(r"veteran status|protected veteran|are you a veteran")),
    ("ethnicity", re.compile(r"ethnicity|race/?ethnicity|^race$")),
    ("why_this_company", re.compile(r"why (do you want to work|this company|our company)|interest(ed)? in (our |this )?company")),
    ("why_this_role", re.compile(r"why (this role|this position|this job)|interested in this (role|position|job)")),
    ("why_should_we_hire_you", re.compile(r"why should we hire|why are you a good fit")),
    ("professional_summary", re.compile(r"tell us about yourself|professional summary|^about you$")),
    ("career_goals", re.compile(r"career goals|five years|professional goals")),
]


def match_rule(question: str, section_context: str = "") -> str | None:
    text = normalize_text(f"{section_context} {question}")
    question_only = normalize_text(question)
    if not text:
        return None
    if question_only in {"name"} or text.endswith(" name"):
        if any(token in text for token in ("education", "university", "college", "institution", "school")):
            return "university" if "college" not in text else "college"
        if any(token in text for token in ("employ", "company", "employer", "work history")):
            return "current_company"
    for category, pattern in RULES:
        if pattern.search(question_only) or pattern.search(text):
            return category
    return None
