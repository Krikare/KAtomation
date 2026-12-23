"""Work-experience calculations that avoid double-counting overlaps."""

from __future__ import annotations

from datetime import date

from app.profile.models import EmploymentRecord
from app.reasoning.dates import parse_partial_date
from app.resume.models import ExtractedEmployment


def _to_records(employment: list[EmploymentRecord] | list[ExtractedEmployment]) -> list[tuple[date, date]]:
    intervals: list[tuple[date, date]] = []
    today = date.today()
    for item in employment:
        start = parse_partial_date(getattr(item, "start_date", ""), end=False)
        currently = bool(getattr(item, "currently_working", False))
        end_raw = getattr(item, "end_date", "")
        present = bool(end_raw) and str(end_raw).strip().lower() in {"present", "current", "now"}
        end = today if currently or not end_raw or present else parse_partial_date(end_raw, end=True)
        if start and end and end >= start:
            intervals.append((start, end))
    return intervals


def merge_intervals(intervals: list[tuple[date, date]]) -> list[tuple[date, date]]:
    if not intervals:
        return []
    ordered = sorted(intervals, key=lambda item: item[0])
    merged = [ordered[0]]
    for start, end in ordered[1:]:
        last_start, last_end = merged[-1]
        if start <= last_end:
            merged[-1] = (last_start, max(last_end, end))
        else:
            merged.append((start, end))
    return merged


def total_months(employment: list[EmploymentRecord] | list[ExtractedEmployment]) -> int:
    months = 0
    for start, end in merge_intervals(_to_records(employment)):
        months += (end.year - start.year) * 12 + (end.month - start.month) + 1
    return max(months, 0)


def total_years(employment: list[EmploymentRecord] | list[ExtractedEmployment], *, decimals: int = 1) -> float:
    months = total_months(employment)
    years = months / 12.0
    return round(years, decimals)


def relevant_years(
    employment: list[EmploymentRecord],
    keywords: list[str],
) -> float:
    if not keywords:
        return total_years(employment)
    lowered = [k.lower() for k in keywords if k]
    matched: list[EmploymentRecord] = []
    for item in employment:
        blob = f"{item.job_title} {item.responsibilities} {item.company}".lower()
        if any(keyword in blob for keyword in lowered):
            matched.append(item)
    if not matched:
        return total_years(employment)
    return total_years(matched)


def experience_band(years: float) -> str:
    if years < 1:
        return "0-1 years"
    if years < 3:
        return "1-3 years"
    if years < 5:
        return "3-5 years"
    if years < 8:
        return "5-8 years"
    if years < 12:
        return "8-12 years"
    return "12+ years"
