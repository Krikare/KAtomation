"""Additional paraphrases for categories that were weak on held-out evaluation."""

from __future__ import annotations

EXTRA_SEEDS: dict[str, list[str]] = {
    "first_name": [
        "Kindly share the forename used on your identity card",
        "What given name should appear on the offer letter?",
        "Forename as printed on passport",
        "Applicant forename",
    ],
    "email": [
        "The mailbox we should use for interview scheduling",
        "Where should interview invitations be sent?",
        "Electronic mailbox for this application",
        "Contact mailbox",
    ],
    "country": [
        "Nation where you currently live",
        "Country you currently inhabit",
        "Which nation is your residence in?",
    ],
    "currently_employed": [
        "Is the job listed above the one you hold today?",
        "Is this role your present employment?",
        "Are you still in the position listed above?",
    ],
    "expected_salary": [
        "The annual package you hope to receive",
        "Compensation you hope this role will pay",
        "The yearly pay you are seeking",
    ],
    "degree": [
        "The academic credential you completed, such as B.Tech or M.S.",
        "Name of the academic credential earned",
        "Credential such as bachelor or master",
    ],
    "highest_qualification": [
        "The most advanced academic credential you hold",
        "Most advanced completed academic credential",
        "Highest completed academic credential",
    ],
    "certifications": [
        "Industry certificates you currently hold",
        "Professional certificates currently held",
        "Credentials and certificates earned",
    ],
    "work_authorization": [
        "Are you legally allowed to take employment in the country of this job?",
        "Permission to take employment in the job country",
        "Allowed to take up employment here?",
    ],
    "require_sponsorship_now": [
        "Do you currently need the company to sponsor a visa?",
        "Need the employer to sponsor a visa today?",
        "Is visa sponsorship needed at present?",
    ],
    "disability_status": [
        "Voluntary disability self-identification",
        "Optional disability self identification question",
        "Self identify disability status voluntarily",
    ],
    "veteran_status": [
        "Voluntary protected veteran self-identification",
        "Optional veteran self identification question",
        "Self identify protected veteran status voluntarily",
    ],
    "university": [
        "Education section: Name of institution",
        "Education: Name",
        "Institution name for this education record",
    ],
    "current_company": [
        "Employment section: Name of employer",
        "Employment: Name",
        "Employer name for this work history record",
    ],
    "relevant_experience_description": [
        "Explain the experience that maps to this vacancy",
        "Narrative of experience matching this vacancy",
        "Describe experience mapped to this opening",
    ],
    "demographic_disclosure_preferences": [
        "I prefer not to answer the voluntary demographic questions",
        "Skip voluntary demographic questions",
        "Do not collect voluntary demographic answers",
    ],
    "voluntary_self_identification": [
        "Complete the voluntary self identification section",
        "OFCCP voluntary self identification page",
        "Voluntary self identification of veteran and disability status",
    ],
    "remote_work_preference": [
        "Do you prefer remote, hybrid, or office-based work?",
        "Office-based, hybrid, or remote preference",
        "Preferred mix of remote and office work",
    ],
    "preferred_name": [
        "The name you would like recruiters to use",
        "Name recruiters should use in conversation",
        "Conversational name preference",
    ],
    "programming_languages": [
        "Languages you use to write software",
        "Software writing languages",
        "Languages used to write code",
    ],
    "unknown": [
        "Confirm email address by typing it again",
        "Secondary emergency contact relationship",
        "Internal requisition cost center code",
        "Captcha challenge text",
        "This posting asks for a haiku about office plants",
        "What is your favorite unused compiler flag?",
        "Describe the taste of last night's soup",
        "How many bicycles are parked outside your building?",
        "Enter the Wi-Fi SSID of a hotel you stayed at in 2016",
        "Name is not enough context without a section, skip",
    ],
}
