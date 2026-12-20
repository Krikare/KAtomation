"""Redact emails, phones, and tokens from log records."""

from __future__ import annotations

import logging
import re

EMAIL_RE = re.compile(r"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", re.I)
PHONE_RE = re.compile(r"\+?\d[\d\s().-]{7,}\d")
TOKEN_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._\-]+", re.I)
LONG_SECRET_RE = re.compile(r"\b[A-Fa-f0-9]{32,}\b")


def redact_text(value: str) -> str:
    redacted = EMAIL_RE.sub("[redacted-email]", value)
    redacted = PHONE_RE.sub("[redacted-phone]", redacted)
    redacted = TOKEN_RE.sub(r"\1[redacted-token]", redacted)
    redacted = LONG_SECRET_RE.sub("[redacted-secret]", redacted)
    return redacted


class RedactingFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_text(record.msg)
        if record.args:
            if isinstance(record.args, dict):
                record.args = {
                    key: redact_text(val) if isinstance(val, str) else val
                    for key, val in record.args.items()
                }
            elif isinstance(record.args, tuple):
                record.args = tuple(
                    redact_text(arg) if isinstance(arg, str) else arg for arg in record.args
                )
        return True
