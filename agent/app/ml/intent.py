"""Extract the actual question intention from company-specific wording."""

from __future__ import annotations

import re

QUESTION_SENTENCE_RE = re.compile(r"(.+?\?)", re.S)
INSTRUCTION_RE = re.compile(
    r"\b("
    r"current employees?"
    r"|please apply"
    r"|if you are (a |an )?(current|former) employee"
    r"|internal workday"
    r"|for current employees"
    r"|note:"
    r"|instructions?:"
    r")\b.*$",
    re.I | re.S,
)
TRAILING_HELP_RE = re.compile(
    r"\s+(current employees?|please apply|internal workday account).*$",
    re.I | re.S,
)


def extract_question_intent(question: str) -> str:
    """Return the interrogative intent while dropping employer instructions.

    Company names and current-employee notes stay out of the classification
    text. Negation and qualifications that belong to the question itself are
    preserved.
    """
    text = (question or "").strip()
    if not text:
        return ""
    sentence = QUESTION_SENTENCE_RE.search(text)
    if sentence:
        text = sentence.group(1).strip()
    text = INSTRUCTION_RE.sub("", text).strip()
    text = TRAILING_HELP_RE.sub("", text).strip()
    return text or (question or "").strip()
