"""High-precision deterministic question mappings used before the ML model."""

from __future__ import annotations

import re

from app.ml.intent import extract_question_intent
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
    ("non_compete_agreement", re.compile(r"non[-\s]?compete|non[-\s]?solicitation|restrictive covenant")),
    ("non_solicitation_agreement", re.compile(r"non[-\s]?solicitation")),
    ("conflict_of_interest", re.compile(r"conflict of interest")),
    ("relatives_at_company", re.compile(r"(relative|partner|spouse|family member).{0,40}(employ|work)|employed by .{0,40}(relative|partner)")),
    ("employee_referral", re.compile(r"employee referral|referred by (an |a )?(employee|staff member)|were you referred|referral from an employee")),
    ("legally_authorized_to_work", re.compile(r"legally authori[sz]ed to work|legal authori[sz]ation to work")),
    ("work_authorization", re.compile(r"authori[sz]ed to work|right to work|work authori[sz]ation|eligib(le|ility) to work|country in which this position")),
    ("require_sponsorship_now", re.compile(r"(currently|now|presently|at present).{0,30}sponsor|sponsor.{0,30}(now|currently|present)")),
    ("require_sponsorship_future", re.compile(r"(future|later).{0,30}sponsor|sponsor.{0,30}(future|later)")),
    ("visa_sponsorship", re.compile(r"visa sponsorship|require sponsorship|need sponsorship|sponsorship for employment")),
    ("consent_privacy", re.compile(r"privacy (policy|notice|statement)|consent to (the )?(processing|privacy)|agree to .{0,40}privacy")),
    ("terms_agreement", re.compile(r"terms (and|&) conditions|terms of use|agree to the terms|i have read and agree")),
    ("marketing_consent", re.compile(r"marketing (email|communication|consent)|receive (job )?alerts|promotional (email|communication)")),
    ("first_name", re.compile(r"^(legal\s+)?(first|given|fore)\s*name$|^(first|given)\s*name\b|forename")),
    ("middle_name", re.compile(r"^middle(\s+name|\s+initial)?$|^m\.?i\.?$")),
    ("last_name", re.compile(r"^(legal\s+)?(last|family)\s*name$|^surname$")),
    ("preferred_name", re.compile(r"preferred\s+name|nickname|name you go by")),
    ("full_name", re.compile(r"^(full|complete|legal)\s+name$|^your name$")),
    ("email", re.compile(r"^(primary\s+)?e-?mail(\s+address)?\b")),
    ("phone_extension", re.compile(r"(phone|telephone|mobile|tel).{0,12}(ext|extension)|^(ext|extension)$|extension number")),
    ("phone_device_type", re.compile(r"(phone|telephone|mobile).{0,16}(device|type)|device type|phone type")),
    ("phone_country_code", re.compile(r"(phone|dial(ing)?|country|calling)\s*(country\s*)?code|isd code|country phone code")),
    ("phone_number", re.compile(r"^(phone|mobile|cell|telephone)(\s+number)?$|^contact number$")),
    ("how_did_you_hear", re.compile(r"how did you hear|how did you learn|source of (this )?application|job posting source|recruiting source|where did you (find|see|hear)")),
    ("previously_employed_here", re.compile(
        r"previously (been )?(worked|employed)|previously been employed|"
        r"ever (been )?(employed|worked)|been employed (here|by|with|at)|"
        r"former employee|worked (for|at) (us|this company|this employer)|"
        r"worked for us before|prior employee|rehire|directly for this employer|"
        r"previous(ly)? employment|employed (here|with us) before"
    )),
    ("address_line_2", re.compile(r"address\s*(line)?\s*2|apartment|suite|unit number")),
    ("address", re.compile(r"^(street\s+)?address(\s+line\s*1)?$|mailing address|home address")),
    ("preferred_location", re.compile(r"preferred (job |work )?location|desired (job |work )?location|location preference")),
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
    ("university", re.compile(r"\buniversity\b|name of (the )?institution|^school$|school or university|institution name")),
    ("degree", re.compile(r"^degree|degree name|academic degree|academic credential")),
    ("specialization", re.compile(r"speciali[sz]ation|^major$|field of study")),
    ("graduation_year", re.compile(r"graduation year|year of graduation|year graduated")),
    ("graduation_status", re.compile(r"graduation status|graduated|currently enrolled")),
    ("cgpa", re.compile(r"\b(cgpa|gpa|grade point)\b")),
    ("current_job_title", re.compile(r"^(job\s+)?title$|^role$|job title|position title")),
    ("current_company", re.compile(r"^(company|employer)(\s+name)?$|company name")),
    ("employment_responsibilities", re.compile(r"role description|job description|responsibilities|duties")),
    ("employment_type", re.compile(r"employment type|job type|position type")),
    ("employment_start_date", re.compile(r"^(from|start date|start year|from year)$")),
    ("employment_end_date", re.compile(r"^(to|end date|end year|to year)$")),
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
    intent = extract_question_intent(question)
    text = normalize_text(f"{section_context} {intent or question}")
    question_only = normalize_text(intent or question)
    raw_question = normalize_text(question)
    if not text:
        return None
    if re.search(r"non[-\s]?compete", question_only) and re.search(r"non[-\s]?solicitation", question_only):
        return "non_compete_agreement"
    if re.search(r"non[-\s]?solicitation", question_only):
        return "non_solicitation_agreement"
    if re.search(r"non[-\s]?compete", question_only):
        return "non_compete_agreement"
    if re.search(r"eligib(le|ility) to work|authori[sz]ed to work|right to work", question_only) and not re.search(
        r"sponsor", question_only
    ):
        return "work_authorization"
    if re.search(r"require .{0,20}sponsor|visa sponsorship|need sponsorship", question_only):
        if re.search(r"future", question_only) and re.search(r"now|currently", question_only):
            return "visa_sponsorship"
        if re.search(r"future", question_only):
            return "require_sponsorship_future"
        return "visa_sponsorship"
    if re.search(r"(relative|partner|spouse|family member).{0,40}(employ|work)", question_only):
        return "relatives_at_company"
    if re.search(r"employee referral|referred by (an |a )?employee|were you referred", question_only):
        return "employee_referral"
    if re.search(r"previously (been )?(worked|employed)|former employee|worked for (this|the) (company|employer)", question_only):
        return "previously_employed_here"
    if question_only in {"name"} or text.endswith(" name"):
        if any(token in text for token in ("education", "university", "college", "institution", "school")):
            return "university" if "college" not in text else "college"
        if any(token in text for token in ("employ", "company", "employer", "work history")):
            return "current_company"
    section = normalize_text(section_context)
    location_questions = {
        "location",
        "city",
        "job location",
        "work location",
        "employment location",
        "internship location",
        "office location",
    }
    if section:
        if any(token in section for token in ("website", "websites", "online presence", "web address")):
            if "linkedin" in question_only:
                return "linkedin_url"
            if "github" in question_only:
                return "github_url"
            if any(token in question_only for token in ("twitter", "facebook", "instagram", "social network", "social media")):
                return None
            if question_only in {"url", "website", "web address", "website url", "link", "portfolio", "portfolio url"} or "website" in question_only or question_only.endswith(" url"):
                return "portfolio_url"
        if any(token in section for token in ("education", "school", "university")):
            if question_only in {"from", "start date", "start year", "from year"}:
                return "education_start_date"
            if question_only in {"to", "end date", "end year", "to year"}:
                return "education_end_date"
            if question_only in location_questions or question_only in {"education location", "school location"}:
                return "education_location"
        if any(token in section for token in ("experience", "employment", "work history", "work experience", "internship")):
            if question_only in {"from", "start date", "start year", "from year", "start month"}:
                return "employment_start_date"
            if question_only in {"to", "end date", "end year", "to year", "end month"}:
                return "employment_end_date"
            if question_only in {"i currently work here", "currently work here", "current job", "currently working"}:
                return "currently_employed"
            if question_only in location_questions:
                return "employment_location"
    for category, pattern in RULES:
        if pattern.search(question_only) or pattern.search(raw_question):
            return category
    for category, pattern in RULES:
        if pattern.search(text):
            return category
    return None
