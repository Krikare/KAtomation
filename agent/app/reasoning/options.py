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

CAREER_FAIR_RE = re.compile(r"\b(career fair|job fair|campus fair|university fair|recruiting event|career event)\b")
CAREERS_SITE_RE = re.compile(
    r"\b((company |corporate |employer )?(careers?|career) (site|website|page|portal)|"
    r"company website|corporate website|employer website)\b"
)


def is_career_fair_option(value: str) -> bool:
    return bool(CAREER_FAIR_RE.search(_norm(value)))


def is_careers_site_option(value: str) -> bool:
    text = _norm(value)
    if not text or is_career_fair_option(text):
        return False
    if text in SOURCE_EQUIVALENTS["company careers site"]:
        return True
    if CAREERS_SITE_RE.search(text):
        return True
    return bool(re.search(r"\b[\w.&-]+ career page\b", text))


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
        if target == canonical or target in aliases or is_careers_site_option(target):
            equivalents = aliases | {canonical}
            break
    if not equivalents:
        equivalents = {target} if target else set()
    normalized = [(_norm(opt), opt) for opt in options if str(opt).strip()]
    for key, original in normalized:
        if key == target:
            return original
    desired_is_site = target in equivalents or is_careers_site_option(target)
    if desired_is_site:
        site_matches = [original for key, original in normalized if is_careers_site_option(key)]
        if len(site_matches) == 1:
            return site_matches[0]
        for key, original in normalized:
            if key in equivalents:
                return original
        ranked = [
            original
            for key, original in normalized
            if is_careers_site_option(key) and not is_career_fair_option(key)
        ]
        if ranked:
            ranked.sort(key=lambda item: (0 if "career page" in _norm(item) or "careers site" in _norm(item) else 1, len(item)))
            return ranked[0]
        return None
    for key, original in normalized:
        if key in equivalents:
            return original
    return match_option(answer, options)


DEGREE_FAMILY_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("btech", re.compile(r"\bb\.?\s*tech\b|\bbtech\b|bachelor of technology")),
    ("be", re.compile(r"bachelor of engineering|\bbeng\b|\bb\.?\s*eng\b|\bb\.e\.?\b|(^|\s)be(\s|$)")),
    ("bs", re.compile(r"bachelor of science|\bbsc\b|\bb\.?\s*sc\b|\bb\.s\.?\b|(^|\s)bs(\s|$)|\(bs\)")),
    ("ba", re.compile(r"bachelor of arts|\bba\b|\bb\.a\.?\b")),
    ("bcom", re.compile(r"bachelor of commerce|\bbcom\b|\bb\.com\b")),
    ("mba", re.compile(r"\bmba\b|master of business")),
    ("mtech", re.compile(r"\bm\.?\s*tech\b|\bmtech\b|master of technology")),
    ("ms", re.compile(r"master of science|\bmsc\b|\bm\.s\.?\b")),
    ("bachelor", re.compile(r"bachelor'?s?( degree)?$|^bachelors?( degree)?$|^undergraduate( degree)?$")),
]


def degree_family(value: str) -> str:
    text = _norm(value).replace(".", "")
    dotted = _norm(value)
    if not dotted:
        return ""
    for family, pattern in DEGREE_FAMILY_PATTERNS:
        if pattern.search(dotted) or pattern.search(text):
            return family
    if "bachelor" in dotted and not any(token in dotted for token in ("science", "arts", "commerce", "technology", "engineering")):
        return "bachelor"
    return ""


def degrees_equivalent(left: str, right: str) -> bool:
    left_family = degree_family(left)
    right_family = degree_family(right)
    if left_family and right_family:
        if left_family == right_family:
            return True
        engineering = {"btech", "be"}
        return left_family in engineering and right_family in engineering
    return _norm(left) == _norm(right)


def _degree_option_rank(option: str, verified_family: str) -> tuple[int, int] | None:
    family = degree_family(option)
    label = _norm(option)
    if verified_family == "btech":
        if family == "btech" and re.search(r"\bb\.?\s*tech\b|\bbtech\b", label):
            return (0, 0)
        if family == "btech":
            return (0, 1)
        if family == "be":
            return (1, 0)
        if family == "bachelor":
            return (2, 0)
        return None
    if verified_family == "be":
        if family == "be":
            return (0, 0)
        if family == "btech":
            return (1, 0)
        if family == "bachelor":
            return (2, 0)
        return None
    if verified_family:
        if family == verified_family:
            return (0, 0)
        if verified_family in {"bs", "ba", "bcom"} and family == "bachelor":
            return (1, 0)
        return None
    return None


def match_degree_option(answer: str, options: list[str]) -> str | None:
    if not options:
        return None
    target = _norm(answer)
    if not target:
        return None
    normalized = [(_norm(opt), opt) for opt in options if str(opt).strip()]
    for key, original in normalized:
        if key == target:
            return original
    family = degree_family(answer)
    ranked: list[tuple[tuple[int, int], str]] = []
    for _, original in normalized:
        rank = _degree_option_rank(original, family)
        if rank is not None:
            ranked.append((rank, original))
    if ranked:
        ranked.sort(key=lambda item: item[0])
        return ranked[0][1]
    if family:
        return None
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
