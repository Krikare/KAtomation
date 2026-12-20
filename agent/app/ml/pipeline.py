"""Serializable sklearn pipeline for question classification."""

from __future__ import annotations

from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion, Pipeline

from app.ml.normalize import TextNormalizer


def build_pipeline(
    *,
    c_value: float = 4.0,
    word_ngram: tuple[int, int] = (1, 2),
    char_ngram: tuple[int, int] = (3, 5),
    calibrate: bool = True,
) -> Pipeline:
    features = FeatureUnion(
        [
            (
                "word",
                TfidfVectorizer(
                    analyzer="word",
                    ngram_range=word_ngram,
                    min_df=1,
                    max_features=60000,
                    sublinear_tf=True,
                    lowercase=False,
                ),
            ),
            (
                "char",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=char_ngram,
                    min_df=1,
                    max_features=80000,
                    sublinear_tf=True,
                    lowercase=False,
                ),
            ),
        ]
    )
    base = LogisticRegression(
        C=c_value,
        max_iter=400,
        solver="lbfgs",
        class_weight="balanced",
    )
    classifier = (
        CalibratedClassifierCV(base, method="sigmoid", cv=3) if calibrate else base
    )
    return Pipeline(
        [
            ("normalize", TextNormalizer()),
            ("features", features),
            ("clf", classifier),
        ]
    )
