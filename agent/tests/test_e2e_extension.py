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
    status = httpx.get("http://127.0.0.1:8765/v1/status", headers=headers, timeout=5)
    status.raise_for_status()
    if status.json().get("storage_kind") != "isolated":
        backend.kill()
        site.kill()
        raise AssertionError("E2E backend is not using isolated test storage.")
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
            page.wait_for_timeout(1800)
            upload_state = page.evaluate(
                """() => ({
                  heading: document.querySelector('[data-step="upload"]')?.classList.contains('active'),
                  info: document.querySelector('[data-step="info"]')?.classList.contains('active'),
                  files: document.getElementById('resume')?.files?.length || 0,
                  clicks: window.__katomationUploadClicks || {},
                  first: document.getElementById('first_name')?.value || '',
                })"""
            )
            assert upload_state["heading"] is True
            assert upload_state["info"] is False
            assert upload_state["files"] == 0
            assert upload_state["clicks"].get("next", 0) == 0
            assert upload_state["clicks"].get("skip", 0) == 0
            assert upload_state["clicks"].get("applyManually", 0) == 0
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
def test_https_origin_start_fills_fields_through_background_proxy(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    if _port_open(8767):
        pytest.fail("Port 8767 is already in use.")
    cert = tmp_path / "cert.pem"
    key = tmp_path / "key.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "1",
            "-nodes",
            "-subj",
            "/CN=127.0.0.1",
        ],
        check=True,
        capture_output=True,
    )
    backend, site, headers = _start_servers(tmp_path)
    https = subprocess.Popen(
        [
            str(ROOT / "agent" / ".venv" / "bin" / "python"),
            str(ROOT / "fixtures" / "application_sites" / "https_server.py"),
            "--port",
            "8767",
            "--cert",
            str(cert),
            "--key",
            str(key),
        ],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        deadline = time.time() + 10
        while time.time() < deadline and not _port_open(8767):
            time.sleep(0.2)
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={**PROFILE, "automation": {"automatic_application": False, "automatic_submission": False}},
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = p.chromium.launch_persistent_context(
                str(tmp_path / "chrome-profile"),
                headless=False,
                ignore_https_errors=True,
                args=[
                    f"--disable-extensions-except={DIST}",
                    f"--load-extension={DIST}",
                    "--ignore-certificate-errors",
                ],
            )
            page = context.new_page()
            console_errors: list[str] = []
            page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
            page.goto("https://127.0.0.1:8767/workday_my_information/index.html?resume=1")
            page.wait_for_timeout(1200)
            # Automatic application is off, so Start/Resume must drive the controller.
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            health = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_BACKEND_STATUS'})")
            assert health["ok"] is True
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_function(
                """() => {
                  const phone = document.getElementById('phone')?.value || '';
                  const city = document.getElementById('city')?.value || '';
                  return Boolean(phone && city);
                }""",
                timeout=15000,
            )
            state = _page_state(page)
            page.bring_to_front()
            popup.wait_for_function(
                """async () => {
                  const status = await chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'});
                  return Boolean(status?.automation?.completedFields > 0);
                }""",
                timeout=10000,
            )
            status = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            context.close()
            assert state["first"] == "Ada"
            assert state["phone"]
            assert state["city"] == "London"
            assert status["ok"] is True
            automation = status["automation"]
            assert automation["detectedFields"] > 0
            assert automation["completedFields"] > 0
            assert automation["lastError"] != "Failed to fetch"
            assert "Failed to fetch" not in str(automation.get("lastError") or "")
            assert not any("blocked by CORS" in item for item in console_errors)
    finally:
        https.terminate()
        https.wait(timeout=5)
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_workday_phone_source_and_manual_controls(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                "personal": {
                    "first_name": "Verified",
                    "last_name": "User",
                    "email": "verified.user@example.com",
                    "phone": "9876543210",
                    "phone_country_code": "+91",
                    "city": "Kurnool",
                    "country": "India",
                },
                "application": {
                    "career_status": "fresher",
                    "previously_worked_for_employer": "no",
                    "former_employee": "no",
                    "preferred_job_source": "Company Careers Site",
                    "phone_device_type": "Mobile",
                    "phone_extension": "",
                },
                "automation": {"automatic_application": False, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_phone_source/index.html")
            page.wait_for_timeout(800)
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('phone')?.value === '9876543210'
                  && (document.getElementById('country_code')?.value || '').includes('91')
                  && document.getElementById('phone_device')?.value === 'Mobile'
                  && document.getElementById('phone_ext')?.value === ''
                  && document.getElementById('prev_employed')?.value === 'No'
                  && document.getElementById('source')?.textContent === 'Careers Website'""",
                timeout=15000,
            )
            filled = {
                "device": page.input_value("#phone_device"),
                "code": page.input_value("#country_code"),
                "phone": page.input_value("#phone"),
                "extension": page.input_value("#phone_ext"),
                "previous": page.input_value("#prev_employed"),
                "source": page.inner_text("#source"),
            }
            page.fill("#phone", "9123456789")
            page.wait_for_timeout(600)
            manual_phone = page.input_value("#phone")
            popup.evaluate("async () => chrome.runtime.sendMessage({type:'PAUSE_AUTOMATION'})")
            page.wait_for_timeout(400)
            page.bring_to_front()
            paused = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            popup.evaluate("async () => chrome.runtime.sendMessage({type:'STOP_AUTOMATION'})")
            page.fill("#phone_ext", "123")
            page.wait_for_timeout(1200)
            stopped_ext = page.input_value("#phone_ext")
            context.close()
            assert filled["device"] == "Mobile"
            assert "91" in filled["code"]
            assert filled["phone"] == "9876543210"
            assert filled["extension"] == ""
            assert filled["previous"] == "No"
            assert filled["source"] == "Careers Website"
            assert manual_phone == "9123456789"
            assert paused["automation"]["paused"] is True
            assert stopped_ext == "123"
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


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_manual_start_cannot_skip_resume_upload(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={**PROFILE, "automation": {"automatic_application": False, "automatic_submission": False}},
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_my_information/index.html")
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_timeout(1500)
            status = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            upload_state = page.evaluate(
                """() => ({
                  heading: document.querySelector('[data-step="upload"]')?.classList.contains('active'),
                  files: document.getElementById('resume')?.files?.length || 0,
                  clicks: window.__katomationUploadClicks || {},
                })"""
            )
            context.close()
            assert upload_state["heading"] is True
            assert upload_state["files"] == 0
            assert upload_state["clicks"].get("next", 0) == 0
            assert status["automation"]["state"] == "WAITING_FOR_RESUME_UPLOAD"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_workday_clicks_next_after_successful_resume_upload(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_upload_success/index.html")
            page.wait_for_timeout(1800)
            before = page.evaluate(
                """() => ({
                  uploadActive: document.querySelector('[data-step="upload"]')?.classList.contains('active'),
                  infoActive: document.querySelector('[data-step="info"]')?.classList.contains('active'),
                  files: document.getElementById('resume')?.files?.length || 0,
                  nextDisabled: document.getElementById('next-upload')?.disabled,
                  successHidden: document.getElementById('upload-success')?.hidden,
                  clicks: window.__katomationUploadClicks || {},
                })"""
            )
            assert before["uploadActive"] is True
            assert before["infoActive"] is False
            assert before["files"] == 0
            assert before["nextDisabled"] is True
            assert before["successHidden"] is True
            assert before["clicks"].get("next", 0) == 0
            assert before["clicks"].get("skip", 0) == 0
            assert before["clicks"].get("applyManually", 0) == 0

            page.set_input_files("#resume", str(RESUME))
            page.wait_for_function(
                """() => document.getElementById('upload-success')?.hidden === false
                  && document.getElementById('next-upload')?.disabled === false
                  && document.querySelector('[data-step="upload"]')?.classList.contains('active')""",
                timeout=5000,
            )
            after_upload = page.evaluate(
                """() => ({
                  uploadActive: document.querySelector('[data-step="upload"]')?.classList.contains('active'),
                  success: document.getElementById('upload-success')?.textContent || '',
                  filename: document.getElementById('uploaded-file')?.textContent || '',
                  nextDisabled: document.getElementById('next-upload')?.disabled,
                })"""
            )
            assert after_upload["uploadActive"] is True
            assert "Successfully Uploaded!" in after_upload["success"]
            assert after_upload["filename"]
            assert after_upload["nextDisabled"] is False

            page.wait_for_function(
                """() => Boolean(
                  document.getElementById('first_name')?.value
                  && document.getElementById('phone')?.value
                  && document.getElementById('city')?.value
                )""",
                timeout=15000,
            )
            completed = page.evaluate(
                """() => ({
                  first: document.getElementById('first_name')?.value || '',
                  last: document.getElementById('last_name')?.value || '',
                  email: document.getElementById('email')?.value || '',
                  phone: document.getElementById('phone')?.value || '',
                  city: document.getElementById('city')?.value || '',
                  clicks: window.__katomationUploadClicks || {},
                  infoActive: document.querySelector('[data-step="info"]')?.classList.contains('active'),
                })"""
            )
            context.close()
            assert completed["clicks"].get("next", 0) == 1
            assert completed["clicks"].get("skip", 0) == 0
            assert completed["first"] == "Ada"
            assert completed["last"] == "Lovelace"
            assert completed["email"] == "ada.lovelace@example.com"
            assert completed["phone"]
            assert completed["city"] == "London"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_dropdown_radio_and_multipage_navigation(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "application": {
                    "career_status": "fresher",
                    "previously_worked_for_employer": "no",
                    "former_employee": "no",
                    "preferred_job_source": "Company Careers Site",
                    "phone_device_type": "Mobile",
                },
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_controls/index.html")
            page.wait_for_function(
                """() => document.getElementById('first_name')?.value === 'Ada'
                  && document.getElementById('phone_device')?.value === 'Mobile'
                  && document.getElementById('source_search')?.dataset.selected === 'Company Careers Site'
                  && document.getElementById('source_hier')?.textContent === 'Careers Website'
                  && document.querySelector('input[name="prev_employed"][value="No"]')?.checked === true""",
                timeout=20000,
            )
            evidence = page.evaluate(
                """() => ({
                  first: document.getElementById('first_name')?.value || '',
                  device: document.getElementById('phone_device')?.value || '',
                  searchValue: document.getElementById('source_search')?.value || '',
                  searchSelected: document.getElementById('source_search')?.dataset.selected || '',
                  hierarchical: document.getElementById('source_hier')?.textContent || '',
                  previousNo: document.querySelector('input[name="prev_employed"][value="No"]')?.checked || false,
                  previousYes: document.querySelector('input[name="prev_employed"][value="Yes"]')?.checked || false,
                  page: [...document.querySelectorAll('.page.active')].map((el) => el.dataset.step),
                })"""
            )
            try:
                applications = _wait_for_submission(page, headers)
            except Exception:
                body = page.inner_text("body")
                context.close()
                raise AssertionError(f"Multipage control workflow failed. Evidence: {evidence}\\n{body}")
            context.close()
            assert evidence["first"] == "Ada"
            assert evidence["device"] == "Mobile"
            assert evidence["searchSelected"] == "Company Careers Site"
            assert evidence["searchValue"] == "Company Careers Site"
            assert evidence["hierarchical"] == "Careers Website"
            assert evidence["previousNo"] is True
            assert evidence["previousYes"] is False
            assert applications and applications[0]["status"] == "SUBMITTED"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_incomplete_required_fields_prevent_navigation(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/incomplete_required/index.html")
            page.wait_for_timeout(5000)
            state = page.evaluate(
                """() => ({
                  first: document.getElementById('first_name')?.value || '',
                  compiler: document.getElementById('favorite_compiler')?.value || '',
                  clicks: document.getElementById('nav-clicks')?.textContent || '0',
                })"""
            )
            context.close()
            assert state["first"] == "Ada"
            assert state["compiler"] == ""
            assert state["clicks"] == "0"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_proofpoint_my_information_live_controls(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {
                    **PROFILE["personal"],
                    "email": "ada.lovelace@example.com",
                    "last_name": "Lovelace",
                },
                "application": {
                    "career_status": "fresher",
                    "previously_worked_for_employer": "no",
                    "former_employee": "no",
                    "preferred_job_source": "Company Careers Site",
                    "phone_device_type": "Mobile",
                    "phone_extension": "",
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_proofpoint_info/index.html")
            page.wait_for_function(
                """() => document.getElementById('emailAddress--emailAddress')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.querySelector('[data-automation-id="phone-device-type"]')?.textContent === 'Mobile'
                  && document.getElementById('source--source')?.dataset.selected === 'Careers Website'
                  && document.querySelector('input[name="previousWorker"][value="false"]')?.checked === true""",
                timeout=20000,
            )
            evidence = page.evaluate(
                """() => ({
                  email: document.getElementById('emailAddress--emailAddress')?.value || '',
                  lastName: document.getElementById('legalNameSection_lastName')?.value || '',
                  device: document.querySelector('[data-automation-id="phone-device-type"]')?.textContent || '',
                  source: document.getElementById('source--source')?.dataset.selected || '',
                  previousNo: document.querySelector('input[name="previousWorker"][value="false"]')?.checked || false,
                  previousYes: document.querySelector('input[name="previousWorker"][value="true"]')?.checked || false,
                  clicks: document.getElementById('nav-clicks')?.textContent || '0',
                  page: document.getElementById('page-state')?.textContent || '',
                  errorsHidden: document.getElementById('error-summary')?.hidden ?? true,
                })"""
            )
            context.close()
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["lastName"] == "Lovelace"
            assert evidence["device"] == "Mobile"
            assert evidence["source"] == "Careers Website"
            assert evidence["previousNo"] is True
            assert evidence["previousYes"] is False
            assert evidence["page"] in {"info", "continued"}
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_reconciliation_dropdown_radio_rerender_and_navigation(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {
                    **PROFILE["personal"],
                    "email": "ada.lovelace@example.com",
                    "last_name": "Lovelace",
                },
                "application": {
                    "career_status": "fresher",
                    "previously_worked_for_employer": "no",
                    "former_employee": "no",
                    "preferred_job_source": "Company Careers Site",
                    "phone_device_type": "Mobile",
                    "phone_extension": "",
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_proofpoint_info/index.html")
            page.wait_for_function(
                """() => document.getElementById('emailAddress--emailAddress')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.querySelector('[data-automation-id="phone-device-type"]')?.textContent === 'Mobile'
                  && document.getElementById('source--source')?.dataset.selected === 'Careers Website'
                  && document.querySelector('input[name="previousWorker"][value="false"]')?.checked === true
                  && document.getElementById('page-state')?.textContent === 'continued'""",
                timeout=25000,
            )
            evidence = page.evaluate(
                """() => ({
                  email: document.getElementById('emailAddress--emailAddress')?.value || '',
                  lastName: document.getElementById('legalNameSection_lastName')?.value || '',
                  device: document.querySelector('[data-automation-id="phone-device-type"]')?.textContent || '',
                  source: document.getElementById('source--source')?.dataset.selected || '',
                  previousNo: document.querySelector('input[name="previousWorker"][value="false"]')?.checked || false,
                  previousYes: document.querySelector('input[name="previousWorker"][value="true"]')?.checked || false,
                  clicks: document.getElementById('nav-clicks')?.textContent || '0',
                  page: document.getElementById('page-state')?.textContent || '',
                  rerenders: document.getElementById('rerender-count')?.textContent || '0',
                  websiteAdds: document.getElementById('website-adds')?.textContent || '0',
                  errorsHidden: document.getElementById('error-summary')?.hidden ?? true,
                })"""
            )
            context.close()
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["lastName"] == "Lovelace"
            assert evidence["device"] == "Mobile"
            assert evidence["source"] == "Careers Website"
            assert evidence["previousNo"] is True
            assert evidence["previousYes"] is False
            assert evidence["page"] == "continued"
            assert int(evidence["rerenders"]) >= 1
            assert evidence["websiteAdds"] == "0"
            assert evidence["errorsHidden"] is True
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_prefilled_data_reconciliation_and_experience_pages(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "employment": [
                    {
                        "id": "emp_1",
                        "company": "Northwind Labs",
                        "job_title": "Software Engineer",
                        "employment_type": "full_time",
                        "start_date": "2021-01",
                        "currently_working": True,
                        "responsibilities": "Parser generated description for Northwind.",
                        "preferred_description": "Developed verified Python services.",
                    },
                    {
                        "id": "emp_2",
                        "company": "Analytical Engines",
                        "job_title": "Research Intern",
                        "employment_type": "internship",
                        "start_date": "2020-01",
                        "end_date": "2020-06",
                        "preferred_description": "Assisted with verified research experiments.",
                    },
                ],
                "education": [
                    {
                        "id": "edu_1",
                        "institution": "University of London",
                        "degree": "BSc",
                        "specialization": "Computer Science",
                        "graduation_year": "2021",
                        "cgpa": "3.9",
                    }
                ],
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_reconcile/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'review'
                  && document.getElementById('last_name')?.value === 'Lovelace'
                  && document.getElementById('email')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('first_name')?.value === 'Ada'
                  && document.getElementById('city')?.value === 'London'""",
                timeout=30000,
            )
            evidence = page.evaluate(
                """() => ({
                  last: document.getElementById('last_name')?.value || '',
                  email: document.getElementById('email')?.value || '',
                  first: document.getElementById('first_name')?.value || '',
                  city: document.getElementById('city')?.value || '',
                  jobs: document.querySelectorAll('.experience-entry').length,
                  descriptions: [...document.querySelectorAll('.description')].map((el) => el.value),
                  school: document.querySelector('.school')?.value || '',
                  degree: document.querySelector('.degree')?.value || '',
                  page: document.getElementById('page-state')?.textContent || '',
                })"""
            )
            context.close()
            assert evidence["last"] == "Lovelace"
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["first"] == "Ada"
            assert evidence["city"] == "London"
            assert evidence["jobs"] == 2
            assert evidence["descriptions"][0] == "Developed verified Python services."
            assert evidence["descriptions"][1] == "Assisted with verified research experiments."
            assert evidence["school"] == "University of London"
            assert evidence["degree"] == "BSc"
            assert evidence["page"] == "review"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_my_experience_reconciliation_and_application_questions(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {
                    **PROFILE["personal"],
                    "city": "Kurnool",
                    "country": "India",
                    "current_location": "Kurnool",
                },
                "employment": [
                    {
                        "id": "emp_1",
                        "company": "Northwind Labs",
                        "job_title": "Software Intern",
                        "employment_type": "internship",
                        "start_date": "2024-01",
                        "end_date": "2024-06",
                        "location": "Hyderabad, Telangana, India",
                        "resume_description": "Parser generated internship summary.",
                        "preferred_description": preferred,
                    }
                ],
                "education": [
                    {
                        "id": "edu_1",
                        "institution": "RGUKT Basar",
                        "degree": "B.Tech",
                        "specialization": "Computer Science",
                        "start_date": "2020",
                        "end_date": "2024",
                        "graduation_year": "2024",
                        "graduation_status": "Graduated",
                        "cgpa": "8.6",
                        "country": "India",
                    }
                ],
                "links": {
                    "linkedin_url": "https://www.linkedin.com/in/adalovelace",
                    "github_url": "https://github.com/adalovelace",
                    "portfolio_url": "https://portfolio.example/ada",
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_experience/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'questions'
                  && document.querySelector('.location')?.value === 'Hyderabad, Telangana, India'
                  && document.querySelector('.degree')?.value !== 'Bachelor of Science (BS)'
                  && document.querySelector('.website-url')?.value.includes('portfolio.example')""",
                timeout=35000,
            )
            evidence = page.evaluate(
                """() => ({
                  location: document.querySelector('.location')?.value || '',
                  description: document.querySelector('.description')?.value || '',
                  degree: document.querySelector('.degree')?.value || '',
                  major: document.querySelector('.major')?.value || '',
                  school: document.querySelector('.school')?.value || '',
                  gpa: document.querySelector('.gpa')?.value || '',
                  eduFrom: document.querySelector('.edu-from')?.value || '',
                  eduTo: document.querySelector('.edu-to')?.value || '',
                  grad: document.querySelector('.grad-status')?.value || '',
                  website: document.querySelector('.website-url')?.value || '',
                  websiteCount: document.querySelectorAll('.website-url').length,
                  websiteAdds: document.getElementById('website-adds')?.textContent || '0',
                  jobs: document.querySelectorAll('.experience-entry').length,
                  schools: document.querySelectorAll('.education-entry').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                  resume: document.getElementById('resume-name')?.textContent || '',
                  linkedin: document.getElementById('linkedin')?.value || '',
                  github: document.getElementById('github')?.value || '',
                  twitter: document.getElementById('twitter')?.value || '',
                  rerenders: document.getElementById('rerender-count')?.textContent || '0',
                  page: document.getElementById('page-state')?.textContent || '',
                  heading: document.querySelector('[data-step="questions"] h2')?.textContent || '',
                  submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["location"] == "Hyderabad, Telangana, India"
            assert evidence["location"] != "Kurnool"
            assert evidence["description"] == preferred
            assert evidence["degree"] in {"B.Tech", "Bachelor of Technology"}
            assert evidence["major"] == "Computer Science"
            assert evidence["school"] == "RGUKT Basar"
            assert evidence["gpa"] == "8.6"
            assert evidence["eduFrom"] == "2020"
            assert evidence["eduTo"] == "2024"
            assert evidence["grad"] == "Graduated"
            assert "https://portfolio.example/ada" in evidence["website"]
            assert evidence["websiteCount"] == 1
            assert evidence["websiteAdds"] == "1"
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert evidence["jobAdds"] == "0"
            assert evidence["schoolAdds"] == "0"
            assert evidence["resume"] == "ada_lovelace.pdf"
            assert evidence["linkedin"] == "https://www.linkedin.com/in/adalovelace"
            assert evidence["github"] == "https://github.com/adalovelace"
            assert evidence["twitter"] == ""
            assert evidence["rerenders"] == "1"
            assert evidence["page"] == "questions"
            assert evidence["heading"] == "Application Questions"
            assert evidence["submitClicked"] == "0"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_full_flow_experience_questions_and_voluntary_disclosures(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {
                    **PROFILE["personal"],
                    "city": "Kurnool",
                    "country": "India",
                    "current_location": "Kurnool",
                },
                "employment": [
                    {
                        "id": "emp_1",
                        "company": "Northwind Labs",
                        "job_title": "Software Intern",
                        "employment_type": "internship",
                        "start_date": "2025-05",
                        "end_date": "2025-09",
                        "currently_working": False,
                        "location": "Hyderabad, Telangana, India",
                        "resume_description": "Parser generated internship summary.",
                        "preferred_description": preferred,
                    }
                ],
                "education": [
                    {
                        "id": "edu_1",
                        "institution": "RGUKT Basar",
                        "degree": "B.Tech",
                        "specialization": "Computer Science",
                    }
                ],
                "links": {
                    "linkedin_url": "https://www.linkedin.com/in/adalovelace",
                    "portfolio_url": "https://portfolio.example/ada",
                },
                "preferences": {"work_authorized": "yes", "sponsorship_required": "no"},
                "screening": {
                    "non_compete": "no",
                    "non_solicitation": "no",
                    "work_authorization_by_country": {"United States": "yes"},
                    "sponsorship_by_country": {"United States": "no"},
                    "relatives_by_employer": {"Proofpoint": "no"},
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_full_flow/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'voluntary'
                  && document.getElementById('city')?.value === 'Kurnool'
                  && document.querySelector('.location')?.value === 'Hyderabad, Telangana, India'""",
                timeout=40000,
            )
            evidence = page.evaluate(
                """() => ({
                  last: document.getElementById('last_name')?.value || '',
                  email: document.getElementById('email')?.value || '',
                  city: document.getElementById('city')?.value || '',
                  location: document.querySelector('.location')?.value || '',
                  from: (document.getElementById('from-month')?.value || '').padStart(2, '0') + '/' + (document.getElementById('from-year')?.value || ''),
                  to: (document.getElementById('to-month')?.value || '').padStart(2, '0') + '/' + (document.getElementById('to-year')?.value || ''),
                  description: document.querySelector('.description')?.value || '',
                  degree: document.querySelector('.degree')?.value || '',
                  website: document.querySelector('.website-url')?.value || '',
                  websiteAdds: document.getElementById('website-adds')?.textContent || '0',
                  resume: document.getElementById('resume-name')?.textContent || '',
                  linkedin: document.getElementById('linkedin')?.value || '',
                  noncompete: document.getElementById('q-noncompete')?.textContent || '',
                  auth: document.getElementById('q-auth')?.textContent || '',
                  sponsor: document.getElementById('q-sponsor')?.textContent || '',
                  relatives: document.getElementById('q-relatives')?.textContent || '',
                  page: document.getElementById('page-state')?.textContent || '',
                  heading: document.querySelector('[data-step="voluntary"] h2')?.textContent || '',
                  submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["last"] == "Lovelace"
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["city"] == "Kurnool"
            assert evidence["location"] == "Hyderabad, Telangana, India"
            assert evidence["from"] == "05/2025"
            assert evidence["to"] == "09/2025"
            assert evidence["description"] == preferred
            assert evidence["degree"] in {"B.Tech", "Bachelor of Technology"}
            assert "https://portfolio.example/ada" in evidence["website"]
            assert evidence["websiteAdds"] == "1"
            assert evidence["resume"] == "ada_lovelace.pdf"
            assert evidence["linkedin"] == "https://www.linkedin.com/in/adalovelace"
            assert evidence["noncompete"] == "No"
            assert evidence["auth"] == "Yes"
            assert evidence["sponsor"] == "No"
            assert evidence["relatives"] == "No"
            assert evidence["page"] == "voluntary"
            assert evidence["heading"] == "Voluntary Disclosures"
            assert evidence["submitClicked"] == "0"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_unknown_screening_answers_pause_safely(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {**PROFILE["personal"], "city": "Kurnool", "country": "India"},
                "employment": [
                    {
                        "id": "emp_1",
                        "company": "Northwind Labs",
                        "job_title": "Software Intern",
                        "employment_type": "internship",
                        "start_date": "2025-05",
                        "end_date": "2025-09",
                        "currently_working": False,
                        "location": "Hyderabad, Telangana, India",
                        "preferred_description": preferred,
                    }
                ],
                "education": [{"id": "edu_1", "institution": "RGUKT Basar", "degree": "B.Tech", "specialization": "Computer Science"}],
                "links": {
                    "linkedin_url": "https://www.linkedin.com/in/adalovelace",
                    "portfolio_url": "https://portfolio.example/ada",
                },
                "preferences": {"work_authorized": "yes", "sponsorship_required": "no"},
                "screening": {
                    "non_compete": "no",
                    "work_authorization_by_country": {"United States": "yes"},
                    "sponsorship_by_country": {"United States": "no"},
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_full_flow/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'questions'""",
                timeout=40000,
            )
            page.wait_for_timeout(2500)
            evidence = page.evaluate(
                """() => ({
                  page: document.getElementById('page-state')?.textContent || '',
                  relatives: document.getElementById('q-relatives')?.textContent || '',
                })"""
            )
            context.close()
            assert evidence["page"] == "questions"
            assert evidence["relatives"] == "Select One"
    finally:
        _stop_servers(backend, site)


def _review_flow_profile(*, authorize_consent: bool) -> dict:
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    profile = {
        **PROFILE,
        "personal": {
            **PROFILE["personal"],
            "city": "Kurnool",
            "country": "India",
            "current_location": "Kurnool",
        },
        "employment": [
            {
                "id": "emp_1",
                "company": "Northwind Labs",
                "job_title": "Software Intern",
                "employment_type": "internship",
                "start_date": "2025-05",
                "end_date": "2025-09",
                "currently_working": False,
                "location": "Hyderabad, Telangana, India",
                "resume_description": "Parser generated internship summary.",
                "preferred_description": preferred,
            }
        ],
        "education": [
            {
                "id": "edu_1",
                "institution": "RGUKT Basar",
                "degree": "B.Tech",
                "specialization": "Computer Science",
                "cgpa": "8.5",
                "graduation_year": "2026",
            }
        ],
        "links": {
            "linkedin_url": "https://www.linkedin.com/in/adalovelace",
            "portfolio_url": "https://portfolio.example/ada",
        },
        "preferences": {"work_authorized": "yes", "sponsorship_required": "no"},
        "application": {
            "career_status": "fresher",
            "previously_worked_for_employer": "no",
            "former_employee": "no",
            "employee_referral": "no",
            "preferred_job_source": "Company Careers Site",
            "phone_device_type": "Mobile",
        },
        "screening": {
            "non_compete": "no",
            "non_solicitation": "no",
            "work_authorization_by_country": {"India": "yes"},
            "sponsorship_by_country": {"India": "no"},
            "relatives_by_employer": {"Proofpoint": "no"},
        },
        "automation": {"automatic_application": True, "automatic_submission": False},
        "demographics": {"disclosure_preference": "prefer_not_to_say"},
    }
    if authorize_consent:
        profile["policy_consents"] = [
            {
                "employer": "Proofpoint",
                "policy_version": "2026-01",
                "consent_type": "privacy",
                "authorized": True,
                "confirmed_read": True,
            },
            {
                "employer": "Proofpoint",
                "policy_version": "2026-01",
                "consent_type": "terms",
                "authorized": True,
                "confirmed_read": True,
            },
        ]
    return profile


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_full_review_audit_corrects_career_fair_and_stops_before_submit(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json=_review_flow_profile(authorize_consent=True),
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_review_flow/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'upload'""",
                timeout=10000,
            )
            page.set_input_files("#resume", str(RESUME))
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'review'
                  && document.getElementById('review-source')?.textContent === 'Proofpoint Career Page'
                  && Number(document.getElementById('review-visits')?.textContent || '0') >= 2
                  && document.getElementById('q-noncompete')?.value === 'No'
                  && document.getElementById('q-auth')?.textContent === 'Yes'
                  && document.getElementById('q-sponsor')?.textContent === 'No'
                  && document.getElementById('q-relatives')?.textContent === 'No'
                  && document.getElementById('privacy-consent')?.checked === true
                  && document.getElementById('terms-consent')?.checked === true""",
                timeout=70000,
            )
            evidence = page.evaluate(
                """() => ({
                  last: document.getElementById('last_name')?.value || '',
                  email: document.getElementById('email')?.value || '',
                  city: document.getElementById('city')?.value || '',
                  source: document.getElementById('source')?.value || '',
                  location: document.querySelector('.location')?.value || '',
                  from: (document.getElementById('from-month')?.value || '').padStart(2, '0') + '/' + (document.getElementById('from-year')?.value || ''),
                  to: (document.getElementById('to-month')?.value || '').padStart(2, '0') + '/' + (document.getElementById('to-year')?.value || ''),
                  description: document.querySelector('.description')?.value || '',
                  degree: document.querySelector('.degree')?.value || '',
                  website: document.querySelector('.website-url')?.value || '',
                  noncompete: document.getElementById('q-noncompete')?.value || '',
                  auth: document.getElementById('q-auth')?.textContent || '',
                  sponsor: document.getElementById('q-sponsor')?.textContent || '',
                  relatives: document.getElementById('q-relatives')?.textContent || '',
                  reviewSource: document.getElementById('review-source')?.textContent || '',
                  reviewCity: document.getElementById('review-city')?.textContent || '',
                  reviewLocation: document.getElementById('review-location')?.textContent || '',
                  reviewLast: document.getElementById('review-last')?.textContent || '',
                  page: document.getElementById('page-state')?.textContent || '',
                  submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
                  hiddenNext: document.getElementById('hidden-next-clicked')?.textContent || '0',
                  reviewVisits: document.getElementById('review-visits')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["last"] == "Lovelace"
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["city"] == "Kurnool"
            assert evidence["source"] == "Proofpoint Career Page"
            assert evidence["location"] == "Hyderabad, Telangana, India"
            assert evidence["from"] == "05/2025"
            assert evidence["to"] == "09/2025"
            assert evidence["description"] == preferred
            assert evidence["degree"] in {"B.Tech", "Bachelor of Technology"}
            assert "https://portfolio.example/ada" in evidence["website"]
            assert evidence["noncompete"] == "No"
            assert evidence["auth"] == "Yes"
            assert evidence["sponsor"] == "No"
            assert evidence["relatives"] == "No"
            assert evidence["reviewSource"] == "Proofpoint Career Page"
            assert evidence["reviewCity"] == "Kurnool"
            assert evidence["reviewLocation"] == "Hyderabad, Telangana, India"
            assert evidence["reviewLast"] == "Lovelace"
            assert evidence["page"] == "review"
            assert evidence["submitClicked"] == "0"
            assert evidence["hiddenNext"] == "0"
            assert int(evidence["reviewVisits"]) >= 2
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_unauthorized_voluntary_consent_pauses(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json=_review_flow_profile(authorize_consent=False),
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_review_flow/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'upload'""",
                timeout=10000,
            )
            page.set_input_files("#resume", str(RESUME))
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'voluntary'""",
                timeout=70000,
            )
            page.wait_for_timeout(2500)
            evidence = page.evaluate(
                """() => ({
                  page: document.getElementById('page-state')?.textContent || '',
                  privacy: document.getElementById('privacy-consent')?.checked || false,
                  terms: document.getElementById('terms-consent')?.checked || false,
                  submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["page"] == "voluntary"
            assert evidence["privacy"] is False
            assert evidence["terms"] is False
            assert evidence["submitClicked"] == "0"
    finally:
        _stop_servers(backend, site)


def _live_progress_profile(*, automatic_application: bool) -> dict:
    return {
        **PROFILE,
        "personal": {
            **PROFILE["personal"],
            "email": "ada.lovelace@example.com",
            "last_name": "Lovelace",
            "country": "India",
        },
        "application": {
            "career_status": "fresher",
            "previously_worked_for_employer": "no",
            "former_employee": "no",
            "preferred_job_source": "Company Careers Site",
            "phone_device_type": "Mobile",
            "phone_extension": "",
        },
        "automation": {"automatic_application": automatic_application, "automatic_submission": False},
    }


def _live_progress_values(page) -> dict:
    return page.evaluate(
        """() => ({
          lastName: document.getElementById('legalNameSection_lastName')?.value || '',
          email: document.getElementById('emailAddress--emailAddress')?.value || '',
          device: document.querySelector('[data-automation-id="phone-device-type"]')?.textContent || '',
          source: document.getElementById('source--source')?.dataset.selected || '',
          previousNo: document.querySelector('input[name="previousWorker"][value="false"]')?.checked || false,
          country: document.getElementById('country')?.value || '',
          page: document.getElementById('page-state')?.textContent || '',
          submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
          navClicks: document.getElementById('nav-clicks')?.textContent || '0',
        })"""
    )


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_live_progress_my_information_is_not_ready_to_submit(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json=_live_progress_profile(automatic_application=False),
            timeout=10,
        ).raise_for_status()
        httpx.post(
            "http://127.0.0.1:8765/v1/history",
            headers=headers,
            json={
                "company_name": "Proofpoint",
                "job_title": "AI Research Intern",
                "job_url": "http://127.0.0.1:8766/workday_live_progress/index.html",
                "status": "SUBMITTED",
                "confirmation": "PRIOR-1",
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_live_progress/index.html")
            page.wait_for_timeout(800)
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('emailAddress--emailAddress')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.querySelector('[data-automation-id="phone-device-type"]')?.textContent === 'Mobile'
                  && document.getElementById('source--source')?.dataset.selected === 'Careers Website'
                  && document.querySelector('input[name="previousWorker"][value="false"]')?.checked === true""",
                timeout=20000,
            )
            status = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            evidence = _live_progress_values(page)
            page.evaluate("() => window.showReview()")
            page.wait_for_timeout(400)
            page.evaluate("() => window.showInfo()")
            page.bring_to_front()
            restart = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert restart["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.getElementById('emailAddress--emailAddress')?.value === 'ada.lovelace@example.com'""",
                timeout=15000,
            )
            after_back = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            page.reload()
            page.wait_for_timeout(800)
            page.bring_to_front()
            reload_start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert reload_start["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.querySelector('[data-automation-id="phone-device-type"]')?.textContent === 'Mobile'""",
                timeout=20000,
            )
            after_reload = _live_progress_values(page)
            context.close()
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_live_progress/index.html")
            page.wait_for_timeout(800)
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            worker_start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert worker_start["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('emailAddress--emailAddress')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('legalNameSection_lastName')?.value === 'Lovelace'
                  && document.querySelector('[data-automation-id="phone-device-type"]')?.textContent === 'Mobile'""",
                timeout=20000,
            )
            after_worker = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            after_worker_values = _live_progress_values(page)
            context.close()
            automation = status["automation"]
            assert evidence["lastName"] == "Lovelace"
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["device"] == "Mobile"
            assert evidence["source"] == "Careers Website"
            assert evidence["previousNo"] is True
            assert evidence["submitClicked"] == "0"
            assert automation["state"] != "READY_TO_SUBMIT"
            assert automation["detectedFields"] > 0
            assert automation.get("workflowStage") == "My Information"
            assert after_back["automation"]["state"] != "READY_TO_SUBMIT"
            assert after_reload["lastName"] == "Lovelace"
            assert after_reload["device"] == "Mobile"
            assert after_worker["automation"]["state"] != "READY_TO_SUBMIT"
            assert after_worker["automation"]["detectedFields"] > 0
            assert after_worker_values["lastName"] == "Lovelace"
            assert after_worker_values["email"] == "ada.lovelace@example.com"
            assert after_worker_values["device"] == "Mobile"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_empty_scan_does_not_become_ready_to_submit(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json=_live_progress_profile(automatic_application=False),
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_empty_scan/index.html")
            page.wait_for_timeout(800)
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_timeout(3500)
            status = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            clicks = page.evaluate("() => document.getElementById('nav-clicks')?.textContent || '0'")
            popup.bring_to_front()
            banner = popup.evaluate(
                """() => ({
                  message: document.getElementById('messaging-status')?.textContent || '',
                  hidden: document.getElementById('messaging-status')?.hidden ?? true,
                  tone: document.getElementById('messaging-status')?.className || '',
                  action: document.getElementById('current-action')?.textContent || '',
                })"""
            )
            context.close()
            automation = status["automation"]
            assert automation["state"] == "SCAN_FAILED"
            assert automation["state"] != "READY_TO_SUBMIT"
            assert clicks == "0"
            assert "Start accepted" not in banner["message"]
            assert "messaging-status--success" not in banner["tone"]
            assert banner["action"] in {"Failed", "Scanning", "Waiting for form"}
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_workday_loading_race_resumes_without_second_click(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={**PROFILE, "automation": {"automatic_application": False, "automatic_submission": False}},
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_loading_race/index.html")
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'info'
                  && document.getElementById('first_name')?.value === 'Ada'
                  && document.getElementById('last_name')?.value === 'Lovelace'
                  && document.getElementById('email')?.value === 'ada.lovelace@example.com'
                  && document.getElementById('city')?.value === 'London'""",
                timeout=25000,
            )
            evidence = page.evaluate(
                """() => ({
                  first: document.getElementById('first_name')?.value || '',
                  last: document.getElementById('last_name')?.value || '',
                  email: document.getElementById('email')?.value || '',
                  city: document.getElementById('city')?.value || '',
                  page: document.getElementById('page-state')?.textContent || '',
                })"""
            )
            context.close()
            assert evidence["first"] == "Ada"
            assert evidence["last"] == "Lovelace"
            assert evidence["email"] == "ada.lovelace@example.com"
            assert evidence["city"] == "London"
            assert evidence["page"] == "info"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_empty_experience_sections_add_and_fill_verified_records(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={
                **PROFILE,
                "personal": {**PROFILE["personal"], "city": "Kurnool", "country": "India"},
                "employment": [
                    {
                        "id": "emp_1",
                        "company": "Northwind Labs",
                        "job_title": "Software Intern",
                        "employment_type": "internship",
                        "start_date": "2025-05",
                        "end_date": "2025-09",
                        "currently_working": False,
                        "location": "Hyderabad, Telangana, India",
                        "preferred_description": preferred,
                    }
                ],
                "education": [
                    {
                        "id": "edu_1",
                        "institution": "RGUKT Basar",
                        "degree": "B.Tech",
                        "specialization": "Computer Science",
                        "graduation_year": "2026",
                        "cgpa": "8.5",
                    }
                ],
                "links": {
                    "linkedin_url": "https://www.linkedin.com/in/adalovelace",
                    "portfolio_url": "https://portfolio.example/ada",
                },
                "automation": {"automatic_application": True, "automatic_submission": False},
            },
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_empty_experience/index.html")
            page.wait_for_function(
                """(preferred) => document.querySelector('.location')?.value === 'Hyderabad, Telangana, India'
                  && Boolean(document.querySelector('.from')?.value)
                  && Boolean(document.querySelector('.to')?.value)
                  && document.querySelector('.description')?.value === preferred
                  && /B\\.Tech|Bachelor of Technology/.test(document.querySelector('.degree')?.value || '')
                  && document.querySelector('.school')?.value === 'RGUKT Basar'
                  && (document.querySelector('.website-url')?.value || '').includes('portfolio.example')
                  && document.getElementById('linkedin')?.value === 'https://www.linkedin.com/in/adalovelace'""",
                arg=preferred,
                timeout=35000,
            )
            evidence = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('.experience-entry').length,
                  schools: document.querySelectorAll('.education-entry').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                  location: document.querySelector('.location')?.value || '',
                  from: document.querySelector('.from')?.value || '',
                  to: document.querySelector('.to')?.value || '',
                  description: document.querySelector('.description')?.value || '',
                  current: document.querySelector('.currently-working')?.checked || false,
                  degree: document.querySelector('.degree')?.value || '',
                  school: document.querySelector('.school')?.value || '',
                  website: document.querySelector('.website-url')?.value || '',
                  linkedin: document.getElementById('linkedin')?.value || '',
                })"""
            )
            context.close()
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert evidence["jobAdds"] == "1"
            assert evidence["schoolAdds"] == "1"
            assert evidence["location"] == "Hyderabad, Telangana, India"
            assert "2025" in evidence["from"]
            assert "2025" in evidence["to"]
            assert evidence["description"] == preferred
            assert evidence["current"] is False
            assert evidence["degree"] in {"B.Tech", "Bachelor of Technology"}
            assert evidence["school"] == "RGUKT Basar"
            assert "https://portfolio.example/ada" in evidence["website"]
            assert evidence["linkedin"] == "https://www.linkedin.com/in/adalovelace"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_missing_required_resume_blocks_next(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={**PROFILE, "automation": {"automatic_application": True, "automatic_submission": False}},
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_missing_resume/index.html")
            page.wait_for_timeout(4000)
            evidence = page.evaluate(
                """() => ({
                  clicks: document.getElementById('nav-clicks')?.textContent || '0',
                  page: document.getElementById('page-state')?.textContent || '',
                })"""
            )
            context.close()
            assert evidence["clicks"] == "0"
            assert evidence["page"] == "experience"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_apply_modal_is_not_treated_as_upload_page(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json={**PROFILE, "automation": {"automatic_application": False, "automatic_submission": False}},
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_apply_modal/index.html")
            page.click("#apply")
            page.wait_for_function("() => document.getElementById('page-state')?.textContent === 'choice'")
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            start = popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            assert start["ok"] is True
            page.wait_for_timeout(1500)
            status = popup.evaluate("async () => chrome.runtime.sendMessage({type:'GET_AUTOMATION_STATUS'})")
            context.close()
            automation = status["automation"]
            assert automation["state"] != "WAITING_FOR_RESUME_UPLOAD"
            assert automation["company"] in {"Proofpoint", ""}
    finally:
        _stop_servers(backend, site)


def _idempotent_profile(*, employment_count: int = 1) -> dict:
    preferred = "Built verified internship systems.\n\n- Implemented REST APIs\n- Wrote integration tests"
    employment = [
        {
            "id": "emp_1",
            "company": "Northwind Labs",
            "job_title": "Software Intern",
            "employment_type": "internship",
            "start_date": "2025-05",
            "end_date": "2025-09",
            "currently_working": False,
            "location": "Hyderabad, Telangana, India",
            "preferred_description": preferred,
        }
    ]
    if employment_count > 1:
        employment.append(
            {
                "id": "emp_2",
                "company": "Campus Cafe",
                "job_title": "Barista",
                "start_date": "2023-01",
                "end_date": "2023-06",
                "currently_working": False,
                "location": "Hyderabad, Telangana, India",
                "preferred_description": "Served customers.",
            }
        )
    return {
        **PROFILE,
        "personal": {**PROFILE["personal"], "city": "Kurnool", "country": "India"},
        "employment": employment,
        "education": [
            {
                "id": "edu_1",
                "institution": "RGUKT Basar",
                "degree": "B.Tech",
                "specialization": "Computer Science",
                "graduation_year": "2026",
                "cgpa": "8.5",
            }
        ],
        "links": {
            "linkedin_url": "https://www.linkedin.com/in/adalovelace",
            "portfolio_url": "https://portfolio.example/ada",
        },
        "automation": {"automatic_application": True, "automatic_submission": False},
    }


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_prefilled_live_experience_records_do_not_click_add(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put("http://127.0.0.1:8765/v1/profile", headers=headers, json=_idempotent_profile(), timeout=10).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_idempotent_experience/index.html?prefill=1")
            page.wait_for_function(
                """() => document.querySelector('.location')?.value === 'Hyderabad, Telangana, India'
                  && document.querySelector('.school')?.value === 'RGUKT Basar'
                  && (document.querySelector('.website-url')?.value || '').includes('portfolio.example')""",
                timeout=35000,
            )
            evidence = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  schools: document.querySelectorAll('#schools .panel').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                  websiteAdds: document.getElementById('website-adds')?.textContent || '0',
                  websites: document.querySelectorAll('.website-url').length,
                  company: document.querySelector('.company')?.value || '',
                  school: document.querySelector('.school')?.value || '',
                })"""
            )
            context.close()
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert evidence["jobAdds"] == "0"
            assert evidence["schoolAdds"] == "0"
            assert evidence["websiteAdds"] == "1"
            assert evidence["websites"] == 1
            assert evidence["company"] == "Northwind Labs"
            assert evidence["school"] == "RGUKT Basar"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_delayed_empty_experience_adds_exactly_once_and_survives_rerender(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put("http://127.0.0.1:8765/v1/profile", headers=headers, json=_idempotent_profile(), timeout=10).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_idempotent_experience/index.html?delay=400")
            page.wait_for_function(
                """() => document.querySelectorAll('#jobs .panel').length === 1
                  && document.querySelectorAll('#schools .panel').length === 1
                  && document.querySelector('.company')?.value === 'Northwind Labs'
                  && document.querySelector('.school')?.value === 'RGUKT Basar'
                  && (document.querySelector('.website-url')?.value || '').includes('portfolio.example')
                  && document.getElementById('rerenders')?.textContent === '1'""",
                timeout=35000,
            )
            evidence = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  schools: document.querySelectorAll('#schools .panel').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                  websiteAdds: document.getElementById('website-adds')?.textContent || '0',
                  websites: document.querySelectorAll('.website-url').length,
                })"""
            )
            page.wait_for_timeout(1500)
            later = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert evidence["jobAdds"] == "1"
            assert evidence["schoolAdds"] == "1"
            assert evidence["websiteAdds"] == "1"
            assert evidence["websites"] == 1
            assert later["jobs"] == 1
            assert later["jobAdds"] == "1"
            assert later["schoolAdds"] == "1"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_manual_consent_acceptance_resumes_to_review_without_submit(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put(
            "http://127.0.0.1:8765/v1/profile",
            headers=headers,
            json=_review_flow_profile(authorize_consent=False),
            timeout=10,
        ).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_review_flow/index.html")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'upload'""",
                timeout=10000,
            )
            page.set_input_files("#resume", str(RESUME))
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'voluntary'""",
                timeout=70000,
            )
            page.wait_for_timeout(2000)
            paused = page.evaluate(
                """() => ({
                  page: document.getElementById('page-state')?.textContent || '',
                  privacy: document.getElementById('privacy-consent')?.checked || false,
                  terms: document.getElementById('terms-consent')?.checked || false,
                })"""
            )
            assert paused["page"] == "voluntary"
            assert paused["privacy"] is False
            assert paused["terms"] is False
            page.check("#privacy-consent")
            page.check("#terms-consent")
            page.wait_for_function(
                """() => document.getElementById('page-state')?.textContent === 'review'""",
                timeout=35000,
            )
            evidence = page.evaluate(
                """() => ({
                  page: document.getElementById('page-state')?.textContent || '',
                  privacy: document.getElementById('privacy-consent')?.checked || false,
                  terms: document.getElementById('terms-consent')?.checked || false,
                  submitClicked: document.getElementById('submit-clicked')?.textContent || '0',
                  jobs: document.querySelectorAll('.experience-entry').length,
                  schools: document.querySelectorAll('.education-entry').length,
                })"""
            )
            consents = httpx.get("http://127.0.0.1:8765/v1/profile", headers=headers, timeout=10).json().get("policy_consents") or []
            context.close()
            assert evidence["page"] == "review"
            assert evidence["privacy"] is True
            assert evidence["terms"] is True
            assert evidence["submitClicked"] == "0"
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert any(item.get("consent_type") == "terms" and item.get("authorized") for item in consents)
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_start_resume_on_populated_experience_does_not_add_records(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put("http://127.0.0.1:8765/v1/profile", headers=headers, json=_idempotent_profile(), timeout=10).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_idempotent_experience/index.html?prefill=1")
            page.wait_for_function(
                """() => document.querySelector('.company')?.value === 'Northwind Labs'
                  && document.querySelectorAll('#jobs .panel').length === 1""",
                timeout=35000,
            )
            sw = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            ext_id = sw.url.split("/")[2]
            popup = context.new_page()
            popup.goto(f"chrome-extension://{ext_id}/popup/popup.html")
            page.bring_to_front()
            popup.evaluate("async () => chrome.runtime.sendMessage({type:'START_AUTOMATION'})")
            page.wait_for_timeout(2000)
            evidence = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  schools: document.querySelectorAll('#schools .panel').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                })"""
            )
            context.close()
            assert evidence["jobs"] == 1
            assert evidence["schools"] == 1
            assert evidence["jobAdds"] == "0"
            assert evidence["schoolAdds"] == "0"
    finally:
        _stop_servers(backend, site)


@pytest.mark.e2e
@pytest.mark.skipif(not DIST.joinpath("manifest.json").exists(), reason="Extension is not built")
def test_duplicate_experience_cleanup_and_user_record_conflict(tmp_path: Path) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    backend, site, headers = _start_servers(tmp_path)
    try:
        httpx.put("http://127.0.0.1:8765/v1/profile", headers=headers, json=_idempotent_profile(), timeout=10).raise_for_status()
        with playwright.sync_playwright() as p:
            context = _launch_extension(p, tmp_path)
            page = context.new_page()
            page.goto("http://127.0.0.1:8766/workday_idempotent_experience/index.html?extras=1")
            page.wait_for_function(
                """() => document.querySelectorAll('#jobs .panel').length === 1
                  && document.querySelectorAll('#schools .panel').length === 1
                  && document.querySelector('.company')?.value === 'Northwind Labs'""",
                timeout=35000,
            )
            cleaned = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  schools: document.querySelectorAll('#schools .panel').length,
                  jobAdds: document.getElementById('job-adds')?.textContent || '0',
                  schoolAdds: document.getElementById('school-adds')?.textContent || '0',
                })"""
            )
            page.goto("http://127.0.0.1:8766/workday_idempotent_experience/index.html?userExtra=1")
            page.wait_for_timeout(4000)
            conflict = page.evaluate(
                """() => ({
                  jobs: document.querySelectorAll('#jobs .panel').length,
                  companies: [...document.querySelectorAll('.company')].map((input) => input.value),
                })"""
            )
            context.close()
            assert cleaned["jobs"] == 1
            assert cleaned["schools"] == 1
            assert cleaned["jobAdds"] == "0"
            assert cleaned["schoolAdds"] == "0"
            assert conflict["jobs"] == 2
            assert "Campus Cafe" in conflict["companies"]
    finally:
        _stop_servers(backend, site)
