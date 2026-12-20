"""PDF/DOCX resume parsing with optional OCR."""

from __future__ import annotations

import io
import re
from pathlib import Path
from uuid import uuid4

from app.knowledge.skills import SKILL_DICTIONARY
from app.resume.models import (
    ExtractedEducation,
    ExtractedEmployment,
    ExtractedProject,
    ParsedResume,
)

EMAIL_RE = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)
PHONE_RE = re.compile(r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}")
LINKEDIN_RE = re.compile(r"https?://(?:www\.)?linkedin\.com/[^\s]+", re.I)
GITHUB_RE = re.compile(r"https?://(?:www\.)?github\.com/[^\s]+", re.I)
URL_RE = re.compile(r"https?://[^\s]+", re.I)
YEAR_RE = re.compile(r"(?:19|20)\d{2}")
DATE_RANGE_RE = re.compile(
    r"((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?((?:19|20)\d{2})\s*[-–to]+\s*"
    r"((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?((?:19|20)\d{2}|present|current)",
    re.I,
)

SECTION_HEADERS = {
    "experience": re.compile(r"^(work\s+)?experience|employment|professional experience|work history$", re.I),
    "education": re.compile(r"^education|academic background|academics$", re.I),
    "skills": re.compile(r"^(technical\s+)?skills|technologies|core competencies$", re.I),
    "projects": re.compile(r"^projects|personal projects|academic projects$", re.I),
    "certifications": re.compile(r"^certifications?|licenses$", re.I),
    "summary": re.compile(r"^(professional\s+)?summary|profile|about|objective$", re.I),
}


def _read_pdf(data: bytes) -> tuple[str, list[str]]:
    import fitz

    warnings: list[str] = []
    doc = fitz.open(stream=data, filetype="pdf")
    texts = [page.get_text("text") for page in doc]
    text = "\n".join(texts).strip()
    if len(text) < 40:
        ocr_text = _ocr_pdf(doc)
        if ocr_text:
            text = ocr_text
            warnings.append("Used OCR because the PDF contained little extractable text.")
        else:
            warnings.append("PDF text was sparse and OCR was unavailable.")
    return text, warnings


def _ocr_pdf(doc) -> str:
    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        return ""
    chunks: list[str] = []
    for page in doc:
        pix = page.get_pixmap(dpi=200)
        image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        chunks.append(pytesseract.image_to_string(image))
    return "\n".join(chunks).strip()


def _read_docx(data: bytes) -> str:
    from docx import Document

    document = Document(io.BytesIO(data))
    return "\n".join(p.text for p in document.paragraphs)


def extract_text(filename: str, data: bytes) -> tuple[str, str, list[str]]:
    suffix = Path(filename).suffix.lower()
    warnings: list[str] = []
    if suffix == ".pdf":
        text, warnings = _read_pdf(data)
        return text, "pymupdf", warnings
    if suffix in {".docx", ".doc"}:
        if suffix == ".doc":
            warnings.append("Legacy .doc is parsed as DOCX when possible; convert to DOCX or PDF if extraction is empty.")
        return _read_docx(data), "python-docx", warnings
    raise ValueError("Unsupported resume type. Use PDF or DOCX.")


def _split_sections(text: str) -> dict[str, str]:
    sections: dict[str, list[str]] = {"header": []}
    current = "header"
    for line in text.splitlines():
        stripped = line.strip()
        matched = None
        for name, pattern in SECTION_HEADERS.items():
            if pattern.match(stripped):
                matched = name
                break
        if matched:
            current = matched
            sections.setdefault(current, [])
            continue
        sections.setdefault(current, []).append(line)
    return {key: "\n".join(value).strip() for key, value in sections.items()}


def _guess_name(header: str) -> tuple[str, str, str]:
    for line in header.splitlines():
        cleaned = line.strip()
        if not cleaned or EMAIL_RE.search(cleaned) or PHONE_RE.search(cleaned) or URL_RE.search(cleaned):
            continue
        if len(cleaned.split()) in {2, 3, 4} and cleaned.replace(" ", "").replace("-", "").isalpha():
            parts = cleaned.split()
            return cleaned, parts[0], parts[-1]
    return "", "", ""


def _extract_skills(text: str) -> list[str]:
    lowered = text.lower()
    found = []
    for skill in SKILL_DICTIONARY:
        if re.search(rf"\b{re.escape(skill)}\b", lowered):
            found.append(skill)
    return found


TITLE_HINT_RE = re.compile(
    r"\b(engineer|developer|manager|analyst|intern|scientist|consultant|director|lead|architect|specialist|officer|designer)\b",
    re.I,
)


def _assign_company_title(headers: list[str]) -> tuple[str, str]:
    if not headers:
        return "", ""
    if len(headers) == 1:
        if TITLE_HINT_RE.search(headers[0]):
            return "", headers[0]
        return headers[0], ""
    first, second = headers[0], headers[1]
    if TITLE_HINT_RE.search(first) and not TITLE_HINT_RE.search(second):
        return second, first
    return first, second


def _parse_employment(section: str) -> list[ExtractedEmployment]:
    records: list[ExtractedEmployment] = []
    lines = [ln.strip() for ln in section.splitlines() if ln.strip()]
    index = 0
    while index < len(lines):
        headers: list[str] = []
        while index < len(lines) and not DATE_RANGE_RE.search(lines[index]):
            headers.append(lines[index])
            index += 1
            if len(headers) >= 3:
                break
        date_match = DATE_RANGE_RE.search(lines[index]) if index < len(lines) else None
        if date_match:
            index += 1
        responsibilities: list[str] = []
        while index < len(lines) and not DATE_RANGE_RE.search(lines[index]):
            # A following company/title pair starts the next role.
            lookahead_date = index + 2 < len(lines) and DATE_RANGE_RE.search(lines[index + 2])
            next_is_date = index + 1 < len(lines) and DATE_RANGE_RE.search(lines[index + 1])
            if responsibilities and (next_is_date or lookahead_date):
                break
            if not responsibilities and (next_is_date or lookahead_date) and TITLE_HINT_RE.search(lines[index]):
                break
            responsibilities.append(lines[index])
            index += 1
        if not headers and not date_match:
            break
        company, title = _assign_company_title(headers[:2])
        start = ""
        end = ""
        current = False
        if date_match:
            start = " ".join(part for part in date_match.group(1, 2) if part).strip()
            end_raw = " ".join(part for part in date_match.group(3, 4) if part).strip()
            if re.search(r"present|current", end_raw, re.I):
                current = True
            else:
                end = end_raw
        if title or company:
            records.append(
                ExtractedEmployment(
                    company=company,
                    job_title=title,
                    start_date=start,
                    end_date=end,
                    currently_working=current,
                    responsibilities=" ".join(responsibilities)[:800],
                    confidence=0.7 if date_match else 0.35,
                )
            )
        if not date_match and not responsibilities:
            break
    return records[:12]


def _parse_education(section: str) -> list[ExtractedEducation]:
    records: list[ExtractedEducation] = []
    blocks = re.split(r"\n{2,}", section) or [section]
    for block in blocks:
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        years = YEAR_RE.findall(block)
        degree = ""
        specialization = ""
        institution = lines[0]
        for line in lines:
            if re.search(r"\b(b\.?tech|b\.?e|bachelor|master|m\.?s|mba|phd|b\.?sc|m\.?tech)\b", line, re.I):
                degree = line
        cgpa_match = re.search(r"(?:cgpa|gpa)\s*[:\-]?\s*([0-9.]+)", block, re.I)
        records.append(
            ExtractedEducation(
                institution=institution,
                degree=degree,
                specialization=specialization,
                start_date=years[0] if len(years) > 1 else "",
                end_date=years[-1] if years else "",
                graduation_year=years[-1] if years else "",
                cgpa=cgpa_match.group(1) if cgpa_match else "",
                confidence=0.5 if years else 0.3,
            )
        )
    return records[:8]


def _parse_projects(section: str) -> list[ExtractedProject]:
    projects: list[ExtractedProject] = []
    for block in re.split(r"\n{2,}", section):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        projects.append(
            ExtractedProject(
                name=lines[0][:120],
                description=" ".join(lines[1:])[:800],
                technologies=_extract_skills(block),
            )
        )
    return projects[:10]


def parse_resume(filename: str, data: bytes) -> ParsedResume:
    text, parser, warnings = extract_text(filename, data)
    sections = _split_sections(text)
    header = sections.get("header", text[:800])
    full_name, first, last = _guess_name(header)
    email_match = EMAIL_RE.search(text)
    phone_match = PHONE_RE.search(text)
    links: dict[str, str] = {}
    if LINKEDIN_RE.search(text):
        links["linkedin_url"] = LINKEDIN_RE.search(text).group(0).rstrip(".,)")
    if GITHUB_RE.search(text):
        links["github_url"] = GITHUB_RE.search(text).group(0).rstrip(".,)")
    skills_section = sections.get("skills", "")
    skills = _extract_skills(skills_section or text)
    certs = [ln.strip(" •-\t") for ln in sections.get("certifications", "").splitlines() if ln.strip()]
    return ParsedResume(
        cv_id=f"cv_{uuid4()}",
        filename=filename,
        full_name=full_name,
        first_name=first,
        last_name=last,
        email=email_match.group(0) if email_match else "",
        phone=phone_match.group(0) if phone_match else "",
        skills=skills,
        professional_summary=sections.get("summary", "")[:1500],
        employment=_parse_employment(sections.get("experience", "")),
        education=_parse_education(sections.get("education", "")),
        projects=_parse_projects(sections.get("projects", "")),
        certifications=certs[:12],
        links=links,
        raw_text=text[:30000],
        parser=parser,
        warnings=warnings,
    )
