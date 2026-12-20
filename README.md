# KAtomation

KAtomation is a local job-application assistant for macOS Apple Silicon. You find the job, log in if needed, and upload your CV directly to the employer portal. After the application form is visible, KAtomation detects the form, preserves values the portal already filled, completes unanswered questions from your verified profile, and submits only when that preference is enabled.

No external LLM, paid AI API, or cloud database is used.

## Architecture

- **Chrome extension (`src/`, Manifest V3, TypeScript, esbuild)**: application-form detection, field scanning, preservation of portal-filled values, field filling, next/submit navigation, Start/Resume fallback, pause/stop UI, and the existing Workday/Greenhouse detectors.
- **Local agent (`agent/`)**: FastAPI on `127.0.0.1:8765`, SQLite profile/history, encrypted payloads, Keychain-backed secrets, resume parsing, job analysis, question classification, and answer resolution.
- **Model (`models/katomation_model.joblib`)**: TF-IDF word + character n-grams and logistic regression, with deterministic high-precision question rules and abstention.
- **Fixtures (`fixtures/application_sites/`)**: local simulated application portals used by Playwright. Real employer sites are not automated test targets.

Personal answers live in the profile store, not in the trained model.

## Setup

```bash
./scripts/setup.sh
```

This recreates `agent/.venv`, installs Python and Node dependencies, trains the model, evaluates it, and builds the extension into `dist/`.

## Start

```bash
./scripts/start.sh
```

Stop with `./scripts/stop.sh`. Optional login startup:

```bash
./scripts/install_launchd.sh
```

## Load the Chrome extension

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked** and select `KAtomation/dist`.
4. Open **Profile**, save your verified details, and confirm the backend is running.
5. Open the employer application. After you upload the CV to that portal and the form appears, KAtomation starts automatically on authorized application sites. Use **Start / Resume Application** if you need to start or continue manually.

KAtomation does not upload your CV to the employer and does not require sending the CV to the local backend.

## One-time profile

Open the extension options page and save:

- personal/contact details
- education and employment
- work authorization and sponsorship, entered explicitly
- salary, notice period, links
- career goals and motivations used only for open-ended questions
- demographic disclosure preference (`Prefer not to say` by default)

The system does not infer gender, disability, ethnicity, veteran status, or work authorization.

## Tests

```bash
npm test
npm run test:vitest
npm run typecheck
npm run build
cd agent && .venv/bin/pytest -m "not e2e"
cd agent && .venv/bin/pytest -m e2e
```

## Model commands

```bash
agent/.venv/bin/python scripts/generate_dataset.py
agent/.venv/bin/python scripts/train_model.py
agent/.venv/bin/python scripts/evaluate_model.py
agent/.venv/bin/python scripts/retrain_model.py
```

## Measured model results

These figures come from `scripts/evaluate_model.py` on the current artifact. They are not targets.

- Held-out accuracy: 89.86% (700 questions)
- Held-out macro F1: 90.35%
- Independent benchmark accuracy: 92.11% (76 questions)
- Unknown-question rejection: 100% on the held-out and benchmark unknown examples
- Model size: 14,876 KB
- Sample inference latency: about 0.9 ms per question on this Mac

The 95% held-out accuracy target was not reached. Production answering still uses deterministic rules, verified profile data, and abstention rather than raw classifier output alone.

## Limitations

- Compatibility is demonstrated on local simulated portals and the existing Workday/Greenhouse detectors. Universal success on every live ATS is not claimed.
- CAPTCHA, MFA, account creation, and password entry are not automated.
- Mandatory attestations and electronic signatures pause for the user.
- Scanned-PDF OCR requires optional Tesseract/`pytesseract`.
- Custom widgets that do not expose accessible DOM/ARIA structure may need a pause.
- Automatic submission is off until you enable it.
- Cross-origin iframes cannot be scanned.
- Live Workday, Greenhouse, Lever, Ashby, iCIMS, Taleo, and SuccessFactors applications were not used as automated test targets.
- Local CV parsing remains available as an optional backend feature and is never required for form automation.
