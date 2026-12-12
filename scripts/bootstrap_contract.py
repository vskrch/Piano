#!/usr/bin/env python3
"""Materialize contract files, registry, and ticket state from SPECS + private manuals."""
from __future__ import annotations

import csv
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPECS = ROOT / "SPECS"
PRIVATE = ROOT / "private" / "sources"


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def copy_master() -> None:
    src = SPECS / "Piano61-Master-Prompt.md"
    write(ROOT / "MASTER_PROMPT.md", src.read_text(encoding="utf-8"))


def split_specs() -> None:
    text = (SPECS / "Piano61-Implementation-Spec.md").read_text(encoding="utf-8")
    markers = [
        ("01-product.md", "# 01 • Product and milestone contract", "# 02 • Exact sound contract"),
        ("02-sound.md", "# 02 • Exact sound contract", "# 03 • Engine and application design"),
        ("03-engine.md", "# 03 • Engine and application design", "# 04 • Touch, layout and piano controls"),
        ("04-touch.md", "# 04 • Touch, layout and piano controls", "# 05 • Offline operation, recording and deployment"),
        ("05-offline.md", "# 05 • Offline operation, recording and deployment", "# 06 • Catalog, arranger and extensions"),
        ("06-catalog.md", "# 06 • Catalog, arranger and extensions", "# 07 • Reference ledger"),
        ("07-sources.md", "# 07 • Reference ledger", "# Test and release protocol"),
        ("qa-protocol.md", "# Test and release protocol", "# Implementation tickets"),
        ("tickets.md", "# Implementation tickets", None),
    ]
    for name, start, end in markers:
        i = text.find(start)
        if i < 0:
            raise SystemExit(f"missing section {start}")
        j = text.find(end, i + 1) if end else len(text)
        if end and j < 0:
            raise SystemExit(f"missing end {end}")
        write(SPECS / name, text[i:j].strip() + "\n")
    # macOS volumes are often case-insensitive; keep the original SPECS/ directory.


VOICE_RE = re.compile(
    r"(?P<stars>\*{0,3})\s*(?P<num>\d{3})\s+(?P<msb>\d+)\s+(?P<lsb>\d+)\s+(?P<pc>\d+)\s+(?P<name>.+?)"
    r"(?=(?:\s+\*{0,3}\s*\d{3}\s+\d+\s+\d+\s+\d+\s+)|$)"
)


def kind_for(num: int) -> str:
    if 1 <= num <= 257 or num == 283:
        return "panel"
    if 258 <= num <= 282:
        return "kit"
    if 284 <= num <= 303:
        return "arpeggio"
    if 304 <= num <= 650:
        return "xglite"
    return "unknown"


def parse_voices() -> list[dict]:
    txt = (PRIVATE / "PSR-E383_DL_A0.txt").read_text(encoding="utf-8", errors="replace")
    # Voice list occupies the English table before Drum Kit List.
    start = txt.find("Click Organ")
    if start < 0:
        start = txt.find("Live! Concert Grand Piano")
    end = txt.find("Drum Kit List", start)
    region = txt[max(0, start - 80) : end if end > 0 else None]
    found: dict[int, dict] = {}
    for raw in region.splitlines():
        line = raw.strip()
        if not line:
            continue
        for m in VOICE_RE.finditer(line):
            num = int(m.group("num"))
            if not (1 <= num <= 650):
                continue
            name = re.sub(r"\s+", " ", m.group("name")).strip(" .")
            # Drop trailing next-column leftovers
            name = re.split(r"\s{2,}", name)[0].strip()
            stars = len(m.group("stars") or "")
            rec = {
                "slot": f"{num:03d}",
                "number": num,
                "kind": kind_for(num),
                "msb": int(m.group("msb")),
                "lsb": int(m.group("lsb")),
                "program_1based": int(m.group("pc")),
                "program_wire": int(m.group("pc")) - 1,
                "stars": stars,
                "name": name,
                "source": "S2 PSR-E383 Data List A0",
            }
            prev = found.get(num)
            if prev and prev["name"] != rec["name"]:
                # Prefer the longer parsed name if collision from OCR wrap
                if len(rec["name"]) > len(prev["name"]):
                    found[num] = rec
            else:
                found[num] = rec
    missing = [n for n in range(1, 651) if n not in found]
    if missing:
        print("MISSING_VOICES", missing[:40], "count", len(missing), file=sys.stderr)
    return [found[n] for n in sorted(found)]


FUNC_RE = re.compile(r"^\s*(\d{3})\s+([A-Za-z0-9\[\] /+\-]+?)\s{2,}")


def parse_functions() -> list[dict]:
    txt = (PRIVATE / "PSR-E383_reference_manual_B0.txt").read_text(encoding="utf-8", errors="replace")
    start = txt.find("001     Transpose")
    if start < 0:
        start = txt.find("Function List")
    end = txt.find("Backup and Initialization", start)
    region = txt[start : end if end > start else start + 40000]
    found: dict[int, dict] = {}
    for line in region.splitlines():
        m = re.match(r"^\s*(\d{3})\s+([A-Za-z\[\]].*?)\s{2,}", line)
        if not m:
            continue
        num = int(m.group(1))
        if not (1 <= num <= 63):
            continue
        name = re.sub(r"\s+", " ", m.group(2)).strip()
        if num not in found:
            found[num] = {"number": f"{num:03d}", "name": name, "source": "S3 Reference Manual B0"}
    missing = [n for n in range(1, 64) if n not in found]
    if missing:
        print("MISSING_FUNCTIONS", missing, file=sys.stderr)
    return [found[n] for n in sorted(found)]


def write_registry(voices: list[dict], functions: list[dict]) -> None:
    vpath = ROOT / "registry" / "voices.csv"
    with vpath.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(
            f,
            fieldnames=[
                "slot",
                "number",
                "kind",
                "msb",
                "lsb",
                "program_1based",
                "program_wire",
                "stars",
                "name",
                "source",
                "grant",
                "public_allow",
            ],
        )
        w.writeheader()
        for v in voices:
            row = dict(v)
            row["grant"] = "unknown"
            row["public_allow"] = "deny"
            w.writerow(row)
    fpath = ROOT / "registry" / "functions.csv"
    with fpath.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["number", "name", "source"])
        w.writeheader()
        w.writerows(functions)
    items = []
    for v in voices:
        items.append(
            {
                "id": f"voice-{v['slot']}",
                "kind": v["kind"],
                "number": v["slot"],
                "title": v["name"],
                "status": "reference-only",
            }
        )
    (ROOT / "registry" / "items.json").write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")
    summary = {
        "model": "Yamaha PSR-E383",
        "keys": 61,
        "midi_range": [36, 96],
        "split_default": 54,
        "voice_count": len(voices),
        "function_count": len(functions),
        "polyphony": 48,
        "s1_checked": "2026-12-12",
        "unknowns": [
            "Authorized Yamaha engine and waveforms not granted",
            "Hardware split qualification 53/54/55 not measured on a PSR-E383",
            "Starred voice setup behavior not captured from hardware",
        ],
        "spot_checks": {},
    }
    want = [1, 7, 12, 258, 283, 284, 304, 650]
    by = {v["number"]: v for v in voices}
    for n in want:
        summary["spot_checks"][f"{n:03d}"] = by.get(n)
    (ROOT / "registry" / "audit.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")


def write_tickets() -> None:
    rows = list(csv.DictReader((SPECS / "Piano61-Tickets.csv").open(encoding="utf-8")))
    tickets = []
    for r in rows:
        deps = [d for d in r["depends_on"].split() if d]
        tickets.append(
            {
                "id": r["id"],
                "epic": r["epic"],
                "role": r["role"],
                "size": r["size"],
                "title": r["title"],
                "depends_on": deps,
                "phase": int(r["phase"]),
                "priority": r["priority"],
                "scope": r["scope"],
                "acceptance": r["acceptance"],
                "paths": r["paths"],
            }
        )
    (ROOT / "plan" / "tickets.json").write_text(json.dumps(tickets, indent=2) + "\n", encoding="utf-8")
    state_path = ROOT / "plan" / "state.json"
    if not state_path.exists():
        state = {
            "updated": None,
            "tickets": {
                t["id"]: {
                    "status": "todo",
                    "evidence": [],
                    "notes": "",
                    "blocked_reason": "",
                }
                for t in tickets
            },
        }
        state_path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    copy_master()
    split_specs()
    voices = parse_voices()
    functions = parse_functions()
    write_registry(voices, functions)
    write_tickets()
    print(f"voices={len(voices)} functions={len(functions)}")
    if len(voices) != 650 or len(functions) != 63:
        sys.exit(2)


if __name__ == "__main__":
    main()
