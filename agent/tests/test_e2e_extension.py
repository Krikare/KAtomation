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
