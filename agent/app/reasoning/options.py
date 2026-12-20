"""Map verified answers onto actual dropdown/radio options."""

from __future__ import annotations

import re

from rapidfuzz import fuzz

YES_TOKENS = {
    "yes",
    "y",
    "true",
    "i am authorized",
    "authorized",
    "i am legally authorized",
    "i do not require sponsorship",
}
NO_TOKENS = {
    "no",
    "n",
    "false",
    "i require sponsorship",
    "need sponsorship",
    "not authorized",
}
DECLINE_TOKENS = {
    "prefer not to say",
    "decline",
    "i don't wish to answer",
    "i do not wish to answer",
    "do not wish to disclose",
    "prefer not to disclose",
    "decline to self-identify",
    "i don't wish to self-identify",
}


def _norm(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


SOURCE_EQUIVALENTS = {
    "company careers site": {
        "company careers site",
        "corporate careers site",
        "careers website",
        "career page",
        "company website",
        "corporate website",
        "employer website",
        "career portal",
        "company career site",
        "company site",
    }
}


def match_country_code_option(answer: str, options: list[str]) -> str | None:
    digits = "".join(ch for ch in (answer or "") if ch.isdigit())
    if digits:
        for option in options:
            option_digits = "".join(ch for ch in option if ch.isdigit())
            if option_digits == digits or option_digits.endswith(digits) or digits.endswith(option_digits):
                return option
            if digits == "91" and "india" in option.lower():
                return option
    return match_option(answer, options)


def match_source_option(answer: str, options: list[str]) -> str | None:
    target = _norm(answer)
    equivalents = set()
    for canonical, aliases in SOURCE_EQUIVALENTS.items():
        if target == canonical or target in aliases:
            equivalents = aliases | {canonical}
            break
    if not equivalents:
        equivalents = {target} if target else set()
    normalized = [(_norm(opt), opt) for opt in options if str(opt).strip()]
    for key, original in normalized:
        if key in equivalents:
            return original
    for key, original in normalized:
        if any(alias in key or key in alias for alias in equivalents if alias):
            return original
    return match_option(answer, options)


def match_option(answer: str, options: list[str], *, threshold: int = 78) -> str | None:
    if not options:
        return None
    target = _norm(answer)
    if not target:
        return None
    normalized = [(_norm(opt), opt) for opt in options if str(opt).strip()]
    for key, original in normalized:
        if key == target:
            return original
    # Boolean / yes-no semantic mapping
    if target in {"yes", "true", "y"}:
        for key, original in normalized:
            if key in YES_TOKENS or re.match(r"^yes(?:\b|[,.:!])", key):
                return original
    if target in {"no", "false", "n"}:
        for key, original in normalized:
            if key in NO_TOKENS or re.match(r"^no(?:\b|[,.:!])", key):
                return original
    if target in {"prefer_not_to_say", "prefer not to say"}:
        for key, original in normalized:
            if key in DECLINE_TOKENS or "prefer not" in key or "decline" in key:
                return original
    best = None
    best_score = 0
    for key, original in normalized:
        score = fuzz.token_set_ratio(target, key)
        if score > best_score:
            best_score = score
            best = original
    if best is not None and best_score >= threshold:
        return best
    return None


def sponsorship_option(requires_sponsorship: str, options: list[str], question: str) -> str | None:
    """Map sponsorship carefully, including negated question wording."""
    q = _norm(question)
    requires = _norm(requires_sponsorship)
    negated = bool(re.search(r"\b(without|no)\b.*sponsor|do not require|don't require|will you not", q))
    if requires in {"yes", "true"}:
        desired = "no" if negated else "yes"
    elif requires in {"no", "false"}:
        desired = "yes" if negated else "no"
    elif requires == "prefer_not_to_say":
        desired = "prefer_not_to_say"
    else:
        return None
    if options:
        return match_option(desired, options)
    return desired


def authorization_option(authorized: str, options: list[str], question: str) -> str | None:
    q = _norm(question)
    value = _norm(authorized)
    negated = bool(re.search(r"not authorized|without authorization|unauthorized", q))
    if value in {"yes", "true"}:
        desired = "no" if negated else "yes"
    elif value in {"no", "false"}:
        desired = "yes" if negated else "no"
    elif value == "prefer_not_to_say":
        desired = "prefer_not_to_say"
    else:
        return None
    if options:
        mapped = match_option(desired, options)
        if mapped:
            return mapped
        if desired == "yes":
            return match_option("I am authorized", options)
        if desired == "no":
            return match_option("I require sponsorship", options)
    return desired
