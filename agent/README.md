# KAtomation local agent

FastAPI service bound to `127.0.0.1:8765`.

```bash
cd agent
python3.13 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
python -m app.main
```

Authenticated routes live under `/v1/*`. Pair with `GET /v1/pair` or open `http://127.0.0.1:8765/pair`.
