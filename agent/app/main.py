"""FastAPI entry point for the KAtomation local agent."""

from __future__ import annotations

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn

from app.api.routes import router
from app.automation.history import HistoryService
from app.automation.session import SessionService
from app.config import AgentConfig, load_config
from app.logging_setup import configure_logging
from app.ml.inference import QuestionClassifier
from app.ml.loader import model_available
from app.profile.service import ProfileService
from app.reasoning.resolver import AnswerResolver
from app.security.auth import LoopbackAndAuthMiddleware
from app.security.crypto import Encryptor
from app.security.keychain import get_or_create_api_token
from app.storage.db import Database

logger = logging.getLogger("katomation")


class HealthResponse(BaseModel):
    """Response schema for the local agent health-check endpoint."""

    status: str
    service: str
    version: str


def create_app(config: AgentConfig | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    resolved_config = config or load_config()
    resolved_config.data_dir.mkdir(parents=True, exist_ok=True)
    configure_logging(resolved_config.log_dir)

    application = FastAPI(
        title=resolved_config.app_name,
        version=resolved_config.app_version,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origin_regex=r"chrome-extension://.*|http://127\.0\.0\.1:.*|http://localhost:.*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.add_middleware(LoopbackAndAuthMiddleware)

    db = Database(resolved_config.db_path, Encryptor())
    classifier = None
    if model_available(resolved_config):
        try:
            classifier = QuestionClassifier.load(resolved_config)
        except Exception as exc:  # noqa: BLE001
            logger.info("Model failed to load: %s", exc)
            classifier = None

    application.state.services = {
        "config": resolved_config,
        "db": db,
        "profiles": ProfileService(db),
        "history": HistoryService(db),
        "sessions": SessionService(db),
        "classifier": classifier,
        "resolver": AnswerResolver(classifier, db),
        "resumes": {},
        "token": get_or_create_api_token(),
    }
    application.include_router(router)

    @application.get("/health", response_model=HealthResponse, tags=["system"])
    def health_check() -> HealthResponse:
        """Report that the KAtomation local agent is running."""
        return HealthResponse(
            status="ok",
            service=resolved_config.app_name,
            version=resolved_config.app_version,
        )

    return application


config = load_config()
app = create_app(config)


def run() -> None:
    """Start the local Uvicorn HTTP server on the configured loopback host and port."""
    uvicorn.run(
        "app.main:app",
        host=config.host,
        port=config.port,
        reload=False,
    )


if __name__ == "__main__":
    run()
