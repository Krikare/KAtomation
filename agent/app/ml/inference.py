"""Question classification with abstention."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from app.config import AgentConfig, load_config
from app.ml.categories import UNKNOWN_LABEL
from app.ml.loader import load_metadata, load_pipeline, model_available
from app.ml.intent import extract_question_intent
from app.ml.normalize import normalize_text
from app.ml.rules import match_rule


@dataclass(frozen=True, slots=True)
class ClassificationResult:
    question: str
    category: str
    raw_category: str
    confidence: float
    margin: float
    abstained: bool
    reason: str
    top_k: list[tuple[str, float]]


class QuestionClassifier:
    def __init__(
        self,
        pipeline: Any,
        *,
        confidence_threshold: float,
        margin_threshold: float,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.pipeline = pipeline
        self.confidence_threshold = confidence_threshold
        self.margin_threshold = margin_threshold
        self.metadata = metadata or {}

    @classmethod
    def load(cls, config: AgentConfig | None = None) -> "QuestionClassifier":
        cfg = config or load_config()
        if not model_available(cfg):
            raise FileNotFoundError("Trained model is not available.")
        pipeline = load_pipeline(cfg)
        metadata = load_metadata(cfg)
        return cls(
            pipeline,
            confidence_threshold=float(metadata.get("confidence_threshold", cfg.confidence_threshold)),
            margin_threshold=float(metadata.get("margin_threshold", cfg.margin_threshold)),
            metadata=metadata,
        )

    def predict_one(self, question: str, section_context: str = "") -> ClassificationResult:
        intent = extract_question_intent(question) or question
        text = intent if not section_context else f"{section_context} {intent}"
        normalized = normalize_text(text)
        if not normalized:
            return ClassificationResult(
                question=question,
                category=UNKNOWN_LABEL,
                raw_category=UNKNOWN_LABEL,
                confidence=0.0,
                margin=0.0,
                abstained=True,
                reason="empty_question",
                top_k=[],
            )
        ruled = match_rule(question, section_context)
        if ruled:
            return ClassificationResult(
                question=question,
                category=ruled,
                raw_category=ruled,
                confidence=0.99,
                margin=0.99,
                abstained=False,
                reason="deterministic_rule",
                top_k=[(ruled, 0.99)],
            )
        proba = self.pipeline.predict_proba([text])[0]
        classes = list(self.pipeline.classes_)
        order = np.argsort(proba)[::-1]
        top_k = [(str(classes[i]), float(proba[i])) for i in order[:5]]
        raw = str(classes[order[0]])
        confidence = float(proba[order[0]])
        second = float(proba[order[1]]) if len(order) > 1 else 0.0
        margin = confidence - second
        abstained = False
        reason = "accepted"
        category = raw
        if raw == UNKNOWN_LABEL:
            abstained = True
            reason = "predicted_unknown"
            category = UNKNOWN_LABEL
        elif confidence < self.confidence_threshold:
            abstained = True
            reason = "low_confidence"
            category = UNKNOWN_LABEL
        elif margin < self.margin_threshold:
            abstained = True
            reason = "low_margin"
            category = UNKNOWN_LABEL
        return ClassificationResult(
            question=question,
            category=category,
            raw_category=raw,
            confidence=confidence,
            margin=margin,
            abstained=abstained,
            reason=reason,
            top_k=top_k,
        )

    def predict_batch(
        self, questions: list[str], section_contexts: list[str] | None = None
    ) -> list[ClassificationResult]:
        contexts = section_contexts or [""] * len(questions)
        return [
            self.predict_one(question, section_context=context)
            for question, context in zip(questions, contexts, strict=False)
        ]
