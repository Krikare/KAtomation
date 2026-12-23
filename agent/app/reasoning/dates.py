"""Date parsing and formatting helpers."""

from __future__ import annotations

import re
from calendar import monthrange
from datetime import date, datetime

MONTHS = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}


def parse_partial_date(value: str, *, end: bool = False) -> date | None:
    text = (value or "").strip()
    if not text:
        return None
    if re.search(r"present|current|now", text, re.I):
        return None
    iso = re.match(r"^(\d{4})-(\d{2})(?:-(\d{2}))?$", text)
    if iso:
        year = int(iso.group(1))
        month = int(iso.group(2))
        day = int(iso.group(3) or (monthrange(year, month)[1] if end else 1))
        return date(year, month, day)
    year_only = re.match(r"^(\d{4})$", text)
    if year_only:
        year = int(year_only.group(1))
        return date(year, 12 if end else 1, 31 if end else 1)
    month_year = re.match(r"^([A-Za-z]+)\.?\s+(\d{4})$", text)
    if month_year and month_year.group(1).lower()[:3] in {k[:3] for k in MONTHS}:
        month = MONTHS.get(month_year.group(1).lower()) or MONTHS.get(month_year.group(1).lower()[:3], 1)
        year = int(month_year.group(2))
        day = monthrange(year, month)[1] if end else 1
        return date(year, month, day)
    slash = re.match(r"^(\d{1,2})/(\d{4})$", text)
    if slash:
        month = int(slash.group(1))
        year = int(slash.group(2))
        day = monthrange(year, month)[1] if end else 1
        return date(year, month, day)
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%m/%d/%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def format_date(value: date, pattern: str) -> str:
    mapping = {
        "YYYY-MM-DD": value.strftime("%Y-%m-%d"),
        "MM/DD/YYYY": value.strftime("%m/%d/%Y"),
        "DD/MM/YYYY": value.strftime("%d/%m/%Y"),
        "MM/YYYY": value.strftime("%m/%Y"),
        "YYYY-MM": value.strftime("%Y-%m"),
        "YYYY": value.strftime("%Y"),
        "MMMM YYYY": value.strftime("%B %Y"),
    }
    return mapping.get(pattern, value.isoformat())


def detect_date_format(question: str, field_type: str) -> str:
    q = question.lower()
    if field_type == "month" or "mm/yyyy" in q or "month/year" in q or "month and year" in q:
        return "MM/YYYY"
    if "dd/mm" in q:
        return "DD/MM/YYYY"
    if "mm/dd" in q:
        return "MM/DD/YYYY"
    if field_type == "date":
        return "YYYY-MM-DD"
    if "year" in q and "month" not in q:
        return "YYYY"
    if re.search(r"\b(from|to|start date|end date|start month|end month)\b", q):
        return "MM/YYYY"
    return "MM/YYYY"
