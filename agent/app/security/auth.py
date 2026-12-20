"""Authenticated extension-to-backend communication."""

from __future__ import annotations

import hmac
from typing import Callable

from fastapi import Header, HTTPException, Request, status
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp

from app.security.keychain import get_or_create_api_token

PUBLIC_PATHS = {"/health", "/docs", "/openapi.json", "/redoc", "/v1/pair"}


def tokens_match(provided: str, expected: str) -> bool:
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def extract_bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not value.strip():
        return None
    return value.strip()


class LoopbackAndAuthMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: ASGIApp, token_provider: Callable[[], str] | None = None) -> None:
        super().__init__(app)
        self._token_provider = token_provider or get_or_create_api_token

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        client_host = request.client.host if request.client else ""
        if client_host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
            return JSONResponse({"detail": "Loopback access only."}, status_code=403)

        host_header = (request.headers.get("host") or "").split(":")[0].lower()
        if host_header and host_header not in {"127.0.0.1", "localhost", "::1", "testserver"}:
            return JSONResponse({"detail": "Invalid Host header."}, status_code=403)

        path = request.url.path
        if request.method == "OPTIONS" or path in PUBLIC_PATHS or path.startswith("/pair"):
            return await call_next(request)

        expected = self._token_provider()
        provided = extract_bearer(request.headers.get("authorization"))
        header_token = request.headers.get("x-katomation-token")
        candidate = provided or (header_token.strip() if header_token else None)
        if not candidate or not tokens_match(candidate, expected):
            return JSONResponse({"detail": "Unauthorized."}, status_code=401)
        return await call_next(request)


def require_token(
    authorization: str | None = Header(default=None),
    x_katomation_token: str | None = Header(default=None),
) -> str:
    expected = get_or_create_api_token()
    candidate = extract_bearer(authorization) or (x_katomation_token.strip() if x_katomation_token else None)
    if not candidate or not tokens_match(candidate, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized.")
    return candidate
