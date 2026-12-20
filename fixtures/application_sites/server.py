#!/usr/bin/env python3
"""Local simulated ATS sites for Playwright tests. Never used against real employers."""

from __future__ import annotations

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 8766), Handler)
    print("Serving simulated application sites on http://127.0.0.1:8766")
    server.serve_forever()


if __name__ == "__main__":
    main()
