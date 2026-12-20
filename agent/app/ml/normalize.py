"""Deterministic text normalization for question classification."""

from __future__ import annotations

import re
import unicodedata

from sklearn.base import BaseEstimator, TransformerMixin

WHITESPACE_RE = re.compile(r"\s+")
PUNCT_KEEP_RE = re.compile(r"[^\w\s+#./-]", re.UNICODE)
REQUIRED_RE = re.compile(r"\b(required|mandatory|optional)\b|\*", re.I)


def normalize_text(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "")
    text = text.replace("\u00a0", " ")
    text = REQUIRED_RE.sub(" ", text)
    text = text.lower()
    text = PUNCT_KEEP_RE.sub(" ", text)
    text = WHITESPACE_RE.sub(" ", text).strip()
    return text


class TextNormalizer(BaseEstimator, TransformerMixin):
    """Sklearn transformer that normalizes raw question strings."""

    def fit(self, X, y=None):  # noqa: N803
        return self

    def transform(self, X):  # noqa: N803
        return [normalize_text(str(item)) for item in X]
