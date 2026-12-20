#!/usr/bin/env python3
"""Generate the KAtomation question-classification dataset."""

from __future__ import annotations

import hashlib
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent"))

from app.ml.categories import CATEGORIES, UNKNOWN_LABEL  # noqa: E402
from app.ml.normalize import normalize_text  # noqa: E402
from app.ml.seeds import SEEDS  # noqa: E402
from app.ml.seeds_extra import EXTRA_SEEDS  # noqa: E402
from app.ml.seeds_more import SEEDS_MORE  # noqa: E402

RNG = random.Random(42)

ATS_PREFIXES = [
    "Workday: {q}",
    "Greenhouse application: {q}",
    "Lever form field — {q}",
    "Ashby question: {q}",
    "Required field: {q}",
    "{q} (required)",
    "Please complete: {q}",
    "Application question: {q}",
]

SECTION_PREFIXES = {
    "first_name": ["Personal details — {q}", "Contact information: {q}", "Legal name: {q}"],
    "last_name": ["Personal details — {q}", "Contact information: {q}", "Legal name: {q}"],
    "email": ["Contact information: {q}", "Personal details — {q}"],
    "phone_number": ["Contact information: {q}", "Personal details — {q}"],
    "university": ["Education — {q}", "Education section: {q}", "Academic history: {q}"],
    "college": ["Education — {q}", "Education section: {q}"],
    "degree": ["Education — {q}", "Academic history: {q}"],
    "specialization": ["Education — {q}", "Academic history: {q}"],
    "current_company": ["Employment — {q}", "Work history: {q}", "Experience: {q}"],
    "current_job_title": ["Employment — {q}", "Work history: {q}"],
    "previous_company": ["Employment — {q}", "Work history: {q}"],
    "employment_start_date": ["Employment — {q}", "Work history: {q}"],
    "employment_end_date": ["Employment — {q}", "Work history: {q}"],
    "education_start_date": ["Education — {q}", "Academic history: {q}"],
    "education_end_date": ["Education — {q}", "Academic history: {q}"],
    "university_name_alias": [],
}

TYPO_MAP = {
    "experience": "experiance",
    "address": "adress",
    "authorization": "authorisation",
    "sponsorship": "sponser ship",
    "linkedin": "linked in",
    "github": "git hub",
    "qualification": "qualificaton",
    "preferred": "prefered",
    "resume": "résumé",
}


def all_seeds() -> dict[str, list[str]]:
    merged = {key: list(value) for key, value in SEEDS.items()}
    for key, value in SEEDS_MORE.items():
        merged.setdefault(key, [])
        merged[key] = list(dict.fromkeys([*merged.get(key, []), *value]))
    for key, value in EXTRA_SEEDS.items():
        merged.setdefault(key, [])
        merged[key] = list(dict.fromkeys([*merged.get(key, []), *value]))
    missing = [c for c in CATEGORIES if c not in merged]
    extra = [c for c in merged if c not in CATEGORIES]
    if missing or extra:
        raise SystemExit(f"Seed/category mismatch missing={missing} extra={extra}")
    return merged


def group_id(label: str, text: str) -> str:
    digest = hashlib.sha1(f"{label}|{normalize_text(text)}".encode("utf-8")).hexdigest()[:12]
    return f"{label}:{digest}"


def maybe_typo(text: str) -> str | None:
    lowered = text.lower()
    for src, dst in TYPO_MAP.items():
        if src in lowered:
            return text.lower().replace(src, dst, 1)
    return None


def expand_examples(label: str, seeds: list[str]) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    seen: set[str] = set()

    def add(text: str, source_seed: str) -> None:
        cleaned = " ".join(text.split()).strip()
        key = normalize_text(cleaned)
        if not key or key in seen:
            return
        seen.add(key)
        rows.append(
            {
                "text": cleaned,
                "label": label,
                "group_id": group_id(label, source_seed),
                "source": "generated",
            }
        )

    for seed in seeds:
        add(seed, seed)
        add(seed.upper(), seed)
        add(seed.lower(), seed)
        for prefix in SECTION_PREFIXES.get(label, []):
            add(prefix.format(q=seed), seed)
        if RNG.random() < 0.45:
            add(RNG.choice(ATS_PREFIXES).format(q=seed), seed)
        typo = maybe_typo(seed)
        if typo:
            add(typo, seed)
        if not seed.endswith("?"):
            add(f"{seed}?", seed)
        add(f"  {seed}  ", seed)
    return rows


def split_groups(rows: list[dict[str, str]]) -> dict[str, list[dict[str, str]]]:
    by_label: dict[str, dict[str, list[dict[str, str]]]] = defaultdict(lambda: defaultdict(list))
    for row in rows:
        by_label[row["label"]][row["group_id"]].append(row)

    splits = {"train": [], "validation": [], "test": []}
    for label, groups in by_label.items():
        group_ids = sorted(groups)
        RNG.shuffle(group_ids)
        n = len(group_ids)
        n_test = max(1, int(round(n * 0.12)))
        n_val = max(1, int(round(n * 0.12)))
        if n_test + n_val >= n:
            n_test = 1
            n_val = 1 if n > 2 else 0
        test_ids = set(group_ids[:n_test])
        val_ids = set(group_ids[n_test : n_test + n_val])
        for gid, items in groups.items():
            if gid in test_ids:
                splits["test"].extend(items)
            elif gid in val_ids:
                splits["validation"].extend(items)
            else:
                splits["train"].extend(items)
    return splits


def write_jsonl(path: Path, rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        handle.write("text,label,group_id,source\n")
        for row in rows:
            text = row["text"].replace('"', '""')
            handle.write(f"\"{text}\",{row['label']},{row['group_id']},{row['source']}\n")


def main() -> None:
    seeds = all_seeds()
    rows: list[dict[str, str]] = []
    for label in CATEGORIES:
        rows.extend(expand_examples(label, seeds[label]))

    # Deduplicate globally by normalized text, keeping first label.
    unique: dict[str, dict[str, str]] = {}
    collisions = 0
    for row in rows:
        key = normalize_text(row["text"])
        if key in unique and unique[key]["label"] != row["label"]:
            collisions += 1
            continue
        unique.setdefault(key, row)
    rows = list(unique.values())
    RNG.shuffle(rows)

    splits = split_groups(rows)
    datasets = ROOT / "datasets"
    write_jsonl(datasets / "training" / "questions.jsonl", splits["train"])
    write_jsonl(datasets / "validation" / "questions.jsonl", splits["validation"])
    write_jsonl(datasets / "training" / "heldout_test.jsonl", splits["test"])
    write_csv(datasets / "training" / "questions.csv", splits["train"])

    stats = {
        "categories": len(CATEGORIES),
        "unknown_label": UNKNOWN_LABEL,
        "total_unique": len(rows),
        "train": len(splits["train"]),
        "validation": len(splits["validation"]),
        "heldout_test": len(splits["test"]),
        "label_collisions_skipped": collisions,
        "per_category": {label: sum(1 for r in rows if r["label"] == label) for label in CATEGORIES},
    }
    (datasets / "training" / "dataset_stats.json").write_text(
        json.dumps(stats, indent=2), encoding="utf-8"
    )
    print(json.dumps({k: stats[k] for k in stats if k != "per_category"}, indent=2))


if __name__ == "__main__":
    main()
