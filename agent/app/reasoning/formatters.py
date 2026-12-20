"""Phone, salary, and address formatting."""

from __future__ import annotations

import re


def digits_only(value: str) -> str:
    return re.sub(r"\D+", "", value or "")


def national_phone(phone: str, country_code: str = "") -> str:
    """Return the verified national number without inventing or dropping subscriber digits."""
    raw = (phone or "").strip()
    if not raw:
        return ""
    digits = digits_only(raw)
    code = digits_only(country_code)
    if code and digits.startswith(code) and len(digits) > len(code):
        return digits[len(code) :]
    if raw.startswith("+") and code and digits.startswith(code) and len(digits) > len(code):
        return digits[len(code) :]
    return digits or raw


def international_phone(phone: str, country_code: str = "") -> str:
    raw = (phone or "").strip()
    if not raw:
        return ""
    digits = digits_only(raw)
    code = digits_only(country_code)
    if raw.startswith("+"):
        return "+" + digits
    if code and digits.startswith(code):
        return "+" + digits
    if code:
        return f"+{code}{digits}"
    return raw


def normalize_phone(phone: str, country_code: str = "") -> str:
    return international_phone(phone, country_code)


def format_salary(amount: str, currency: str = "", field_hint: str = "") -> str:
    text = (amount or "").strip()
    if not text:
        return ""
    hint = field_hint.lower()
    numeric = re.sub(r"[^\d.]", "", text)
    if "lakh" in hint or "lpa" in hint:
        return text
    if currency and currency.upper() not in text.upper():
        if numeric:
            return f"{currency.upper()} {numeric}"
    return text


def format_address(personal) -> str:
    parts = [
        personal.address,
        personal.address_line_2,
        personal.city,
        personal.state,
        personal.postal_code,
        personal.country,
    ]
    return ", ".join(part.strip() for part in parts if part and part.strip())
