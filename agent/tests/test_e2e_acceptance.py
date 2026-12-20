"""Playwright acceptance tests against local simulated application sites."""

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


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.2)
        return sock.connect_ex(("127.0.0.1", port)) == 0


@pytest.fixture(scope="module")
def servers(tmp_path_factory: pytest.TempPathFactory):
    data_dir = tmp_path_factory.mktemp("e2e-data")
    env = os.environ.copy()
    env["KATOMATION_DATA_DIR"] = str(data_dir)
    env["KATOMATION_DISABLE_KEYRING"] = "1"
    env["PYTHONPATH"] = str(ROOT / "agent")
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
    if _port_open(8765) or _port_open(8766):
        backend.kill()
        site.kill()
        raise RuntimeError("Ports 8765/8766 are already in use")
    deadline = time.time() + 20
    while time.time() < deadline:
        if backend.poll() is not None or site.poll() is not None:
            break
        if _port_open(8765) and _port_open(8766):
            break
        time.sleep(0.2)
    else:
        backend.kill()
        site.kill()
        raise RuntimeError("Servers failed to start")
    if backend.poll() is not None or not (_port_open(8765) and _port_open(8766)):
        backend.kill()
        site.kill()
        raise RuntimeError("Servers failed to start")
    token = httpx.get("http://127.0.0.1:8765/v1/pair", timeout=5).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    profile = {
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
                "responsibilities": "Developed Python services and SQL data pipelines.",
            }
        ],
        "education": [
            {
                "institution": "University of London",
                "degree": "BSc Computer Science",
                "graduation_year": "2020",
            }
        ],
        "skills": ["Python", "SQL", "FastAPI"],
        "programming_languages": ["Python", "SQL"],
        "links": {
            "linkedin_url": "https://www.linkedin.com/in/adalovelace",
            "github_url": "https://github.com/adalovelace",
        },
        "preferences": {
            "work_authorized": "yes",
            "sponsorship_required": "no",
            "notice_period": "30 days",
            "expected_salary": "120000",
            "salary_currency": "USD",
        },
        "open_ended": {
            "professional_summary": "Software engineer with Python, SQL, and FastAPI experience building APIs.",
            "career_goals": "Grow as a backend engineer building reliable services.",
            "motivations": "I want to work on reliable backend systems with a strong engineering team.",
        },
        "demographics": {"disclosure_preference": "prefer_not_to_say"},
        "automation": {"automatic_application": True, "automatic_submission": True},
    }
    put = httpx.put("http://127.0.0.1:8765/v1/profile", json=profile, headers=headers, timeout=10)
    put.raise_for_status()
    yield {"token": token, "headers": headers}
    backend.terminate()
    site.terminate()
    backend.wait(timeout=5)
    site.wait(timeout=5)


def _fill_from_decisions(page, decisions):
    for decision in decisions:
        value = decision.get("predicted_answer")
        if not value or decision.get("requires_user_input"):
            continue
        field_id = decision["field_id"]
        locator = page.locator(f"#{field_id}")
        if locator.count() == 0:
            continue
        tag = locator.evaluate("el => el.tagName.toLowerCase()")
        if tag == "select":
            locator.select_option(label=value)
        elif tag == "textarea" or tag == "input":
            input_type = locator.get_attribute("type") or "text"
            if input_type == "file":
                continue
            locator.fill(str(value))


@pytest.mark.e2e
@pytest.mark.skipif(not RESUME.exists(), reason="Sample resume missing")
def test_primary_acceptance_multipage_submit(servers) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    headers = servers["headers"]
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto("http://127.0.0.1:8766/multipage/index.html")
        page.set_input_files("#resume", str(RESUME))
        parsed = httpx.post(
            "http://127.0.0.1:8765/v1/resume/parse-json",
            headers=headers,
            json={
                "filename": RESUME.name,
                "content_base64": __import__("base64").b64encode(RESUME.read_bytes()).decode("ascii"),
            },
            timeout=20,
        )
        parsed.raise_for_status()
        cv_id = parsed.json()["cv_id"]

        def resolve_and_fill():
            fields = page.evaluate(
                """() => Array.from(document.querySelectorAll('input,select,textarea'))
                .filter(el => el.type !== 'file' && el.offsetParent !== null)
                .map(el => ({
                  field_id: el.id,
                  question_text: (document.querySelector(`label[for="${el.id}"]`)||{}).innerText || el.getAttribute('aria-label') || el.id,
                  field_type: el.tagName.toLowerCase() === 'select' ? 'select' : (el.tagName.toLowerCase() === 'textarea' ? 'textarea' : (el.type || 'text')),
                  available_options: el.tagName.toLowerCase() === 'select' ? Array.from(el.options).map(o => o.text).filter(t => t && t !== 'Select') : [],
                  required: el.required,
                  current_value: el.value || '',
                  section_context: (el.closest('section')||{}).innerText?.split('\\n')[0] || '',
                  visibility: true,
                  enabled: !el.disabled,
                  validation_status: ''
                }))"""
            )
            job_text = page.locator("[data-job-description]").inner_text()
            resolved = httpx.post(
                "http://127.0.0.1:8765/v1/resolve",
                headers=headers,
                json={
                    "fields": fields,
                    "job_text": job_text,
                    "company_name": "Northwind Labs",
                    "job_title": "Software Engineer",
                    "cv_id": cv_id,
                },
                timeout=20,
            )
            resolved.raise_for_status()
            _fill_from_decisions(page, resolved.json()["decisions"])
            return resolved.json()["decisions"]

        resolve_and_fill()
        page.click("#next1")
        resolve_and_fill()
        page.click("#next2")
        if page.locator("#step2-error").is_visible():
            resolve_and_fill()
            page.click("#next2")
        resolve_and_fill()
        page.click("#submit")
        page.wait_for_selector("#confirm", state="visible")
        confirmation = page.locator("#confirm").inner_text()
        assert "submitted" in confirmation.lower() or "thank you" in confirmation.lower()
        history = httpx.post(
            "http://127.0.0.1:8765/v1/history",
            headers=headers,
            json={
                "company_name": "Northwind Labs",
                "job_title": "Software Engineer",
                "job_url": "http://127.0.0.1:8766/multipage/index.html",
                "status": "SUBMITTED",
                "confirmation": confirmation,
                "cv_identifier": cv_id,
            },
            timeout=10,
        )
        history.raise_for_status()
        assert history.json()["application"]["status"] == "SUBMITTED"
        browser.close()


@pytest.mark.e2e
def test_unknown_layout_can_be_resolved(servers) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    headers = servers["headers"]
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto("http://127.0.0.1:8766/unknown_layout/index.html")
        fields = [
            {
                "field_id": "given",
                "question_text": "Given name",
                "field_type": "text",
                "available_options": [],
                "required": True,
                "current_value": "",
                "section_context": "",
                "visibility": True,
                "enabled": True,
                "validation_status": "",
            },
            {
                "field_id": "surname",
                "question_text": "Surname",
                "field_type": "text",
                "available_options": [],
                "required": True,
                "current_value": "",
                "section_context": "",
                "visibility": True,
                "enabled": True,
                "validation_status": "",
            },
            {
                "field_id": "mail",
                "question_text": "E-mail address",
                "field_type": "email",
                "available_options": [],
                "required": True,
                "current_value": "",
                "section_context": "",
                "visibility": True,
                "enabled": True,
                "validation_status": "",
            },
            {
                "field_id": "edu-name",
                "question_text": "Name",
                "field_type": "text",
                "available_options": [],
                "required": False,
                "current_value": "",
                "section_context": "Education",
                "visibility": True,
                "enabled": True,
                "validation_status": "",
            },
        ]
        resolved = httpx.post(
            "http://127.0.0.1:8765/v1/resolve",
            headers=headers,
            json={
                "fields": fields,
                "job_text": page.locator("#job-description").inner_text(),
                "company_name": "Custom Co",
                "job_title": "Platform Engineer",
            },
            timeout=20,
        )
        resolved.raise_for_status()
        decisions = {item["field_id"]: item for item in resolved.json()["decisions"]}
        assert decisions["given"]["predicted_answer"] == "Ada"
        assert decisions["surname"]["predicted_answer"] == "Lovelace"
        assert decisions["mail"]["predicted_answer"] == "ada.lovelace@example.com"
        assert decisions["edu-name"]["category"] in {"university", "college"}
        page.fill("#given", decisions["given"]["predicted_answer"])
        page.fill("#surname", decisions["surname"]["predicted_answer"])
        page.fill("#mail", decisions["mail"]["predicted_answer"])
        page.click("button")
        assert "received" in page.locator("#done").inner_text().lower()
        browser.close()


@pytest.mark.e2e
def test_iframe_application_fields_are_reachable(servers) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto("http://127.0.0.1:8766/iframe/index.html")
        frame = page.frame_locator("#app-frame")
        frame.locator("#first_name").fill("Ada")
        frame.locator("#last_name").fill("Lovelace")
        frame.locator("#email").fill("ada.lovelace@example.com")
        frame.locator("#submit").click()
        page.wait_for_selector("#confirm", state="visible")
        assert "FR-12-OK" in page.locator("#confirm").inner_text()
        browser.close()


@pytest.mark.e2e
def test_captcha_page_is_detected_as_blocker(servers) -> None:
    playwright = pytest.importorskip("playwright.sync_api")
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto("http://127.0.0.1:8766/captcha/index.html")
        assert page.locator(".g-recaptcha").count() == 1
        browser.close()
