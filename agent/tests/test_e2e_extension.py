"""Extension-driven Playwright tests for form detection, not CV capture."""

from __future__ import annotations

import os
import socket
import subprocess
import time
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[2]
RESUME = ROOT / "fixtures" / "cv" / "ada_lovelace.pdf"
DIST = ROOT / "dist"

PROFILE = {
    "personal": {
        "first_name": "Ada",
        "last_name": "Lovelace",
        "email": "ada.lovelace@example.com",
        "phone": "+1 415 555 0199",
        "city": "London",
        "country": "United Kingdom",
    },
    "employment": [
        {
            "company": "Northwind Labs",
            "job_title": "Software Engineer",
            "start_date": "2021-01",
            "currently_working": True,
            "responsibilities": "Developed Python services.",
        }
    ],
    "skills": ["Python", "SQL", "FastAPI"],
    "links": {"linkedin_url": "https://www.linkedin.com/in/adalovelace"},
    "preferences": {"work_authorized": "yes", "sponsorship_required": "no"},
    "open_ended": {
        "professional_summary": "Software engineer with Python experience.",
        "motivations": "I want to build reliable backend systems.",
    },
    "automation": {"automatic_application": True, "automatic_submission": True},
}


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.2)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def _page_state(page) -> dict:
    return page.evaluate(
        """() => ({
          first: document.getElementById('first_name')?.value || '',
          last: document.getElementById('last_name')?.value || '',
          email: document.getElementById('email')?.value || '',
          phone: document.getElementById('phone')?.value || '',
          city: document.getElementById('city')?.value || '',
          years: document.getElementById('years')?.value || '',
          auth: document.getElementById('auth')?.value || '',
          sponsor: document.getElementById('sponsor')?.value || '',
          linkedin: document.getElementById('linkedin')?.value || '',
          summary: document.getElementById('summary')?.value || '',
          confirmHidden: document.getElementById('confirm')?.hidden,
        })"""
    )


def _start_servers(tmp_path: Path):
    if _port_open(8765) or _port_open(8766):
        pytest.fail("Ports 8765/8766 are already in use; stop leftover KAtomation processes first.")
    env = os.environ.copy()
    env["KATOMATION_DATA_DIR"] = str(tmp_path / "data")
    env["KATOMATION_DISABLE_KEYRING"] = "1"
    backend = subprocess.Popen(
        [str(ROOT / "agent" / ".venv" / "bin" / "python"), "-m", "app.main"],
        cwd=str(ROOT / "agent"),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    site = subprocess.Popen(
        [str(ROOT / "agent" / ".venv" / "bin" / "python"), str(ROOT / "fixtures" / "application_sites" / "server.py")],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    deadline = time.time() + 20
    while time.time() < deadline and not (_port_open(8765) and _port_open(8766)):
        if backend.poll() is not None or site.poll() is not None:
            break
        time.sleep(0.2)
    if backend.poll() is not None or not _port_open(8765):
        output = backend.stdout.read().decode("utf-8", "replace") if backend.stdout else ""
        backend.kill()
        site.kill()
        raise AssertionError(f"Backend failed to start:\n{output}")
    token = httpx.get("http://127.0.0.1:8765/v1/pair", timeout=5).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    httpx.put("http://127.0.0.1:8765/v1/profile", headers=headers, json=PROFILE, timeout=10).raise_for_status()
    return backend, site, headers


def _stop_servers(backend, site) -> None:
    backend.terminate()
    site.terminate()
    backend.wait(timeout=5)
    site.wait(timeout=5)


def _wait_for_submission(page, headers) -> list[dict]:
    page.wait_for_selector("#confirm", state="visible", timeout=25000)
    applications: list[dict] = []
    history_deadline = time.time() + 8
    while time.time() < history_deadline:
        history = httpx.get("http://127.0.0.1:8765/v1/history", headers=headers, timeout=10)
        history.raise_for_status()
        applications = history.json()["applications"]
        if applications and applications[0]["status"] == "SUBMITTED":
            break
        time.sleep(0.2)
    return applications


def _launch_extension(playwright, tmp_path: Path):
    return playwright.chromium.launch_persistent_context(
        str(tmp_path / "chrome-profile"),
        headless=False,
        args=[
            f"--disable-extensions-except={DIST}",
            f"--load-extension={DIST}",
        ],
    )


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_extension_detects_form_and_completes_without_cv_transfer(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/multipage/index.html")
            try:
                applications = _wait_for_submission(page, headers)
            except Exception:
                state = _page_state(page)
                body = page.inner_text("body")
                context.close()
                raise AssertionError(
                    "Extension did not complete the application from form detection.\n"
                    f"Field state: {state}\nPage text:\n{body}"
                )
            body = page.inner_text("body").lower()
            context.close()
            assert "thank you" in body or "submitted" in body
            assert applications, "Application history was not recorded"
            assert applications[0]["status"] == "SUBMITTED"
            assert applications[0]["confirmation"]
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_extension_resumes_application_with_portal_values_preserved(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/multipage_resume/index.html")
            try:
                applications = _wait_for_submission(page, headers)
            except Exception:
                state = _page_state(page)
                context.close()
                raise AssertionError(f"Resume workflow failed. Field state: {state}")
            first = page.evaluate("() => document.getElementById('first_name')?.value || ''")
            context.close()
            assert first in {"", "Ada"}
            assert applications and applications[0]["status"] == "SUBMITTED"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_workday_my_information_after_portal_cv_upload(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_my_information/index.html")
            page.wait_for_timeout(800)
            # The user uploads the CV to the employer portal. KAtomation does not capture it.
            page.set_input_files("#resume", str(RESUME))
            try:
                applications = _wait_for_submission(page, headers)
            except Exception:
                state = _page_state(page)
                body = page.inner_text("body")
                context.close()
                raise AssertionError(
                    "Workday My Information workflow failed.\n"
                    f"Field state: {state}\nPage text:\n{body}"
                )
            context.close()
            assert applications and applications[0]["status"] == "SUBMITTED"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_workday_resume_existing_my_information_without_another_upload(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_my_information/index.html?resume=1")
            try:
                applications = _wait_for_submission(page, headers)
            except Exception:
                state = _page_state(page)
                body = page.inner_text("body")
                context.close()
                raise AssertionError(
                    "Existing Workday application was not resumed.\n"
                    f"Field state: {state}\nPage text:\n{body}"
                )
            context.close()
            assert applications and applications[0]["status"] == "SUBMITTED"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_extension_pauses_on_captcha(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/captcha/index.html")
            page.wait_for_timeout(4000)
            current_url = page.url
            history = httpx.get("http://127.0.0.1:8765/v1/history", headers=headers, timeout=10)
            history.raise_for_status()
            applications = history.json()["applications"]
            context.close()
            assert current_url.endswith("/captcha/index.html")
            assert applications, "CAPTCHA pause was not recorded"
            assert applications[0]["status"] == "PAUSED"
            assert "CAPTCHA" in (applications[0].get("errors") or "")
    finally:
        _stop_servers(backend, site)
