#!/usr/bin/env python3
"""Score measurable Piano61 UX, performance, and quality gates.

Certified Yamaha identity, physical iPad latency, and release sign-off stay
out of this score. Those gates need external evidence.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def run(cmd: list[str], timeout: int = 180) -> tuple[int, str]:
    env = os.environ.copy()
    proc = subprocess.run(
        cmd,
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )
    out = (proc.stdout or "") + (proc.stderr or "")
    return proc.returncode, out


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def main() -> int:
    checks: list[dict[str, object]] = []

    def add(name: str, ok: bool, detail: str) -> None:
        checks.append({"name": name, "ok": ok, "detail": detail})

    code, out = run(["npm", "run", "typecheck"], timeout=60)
    add("typecheck", code == 0, "pass" if code == 0 else out[-400:])

    code, out = run(["npm", "test"], timeout=60)
    add("unit", code == 0, "pass" if code == 0 else out[-400:])

    app = read("src/ui/App.tsx")
    keys = app[app.find('className="keys"') :]
    add("no_layout_on_note_on", "getBoundingClientRect" not in keys, "keys pointer handlers")
    add("coalesced_moves", "getCoalescedEvents" in app or "coalescedClientPoints" in app, "pointer move path")
    add("metro_level_ui", "Metro level" in app, "settings control")
    add("fullscreen_ui", "Fullscreen" in app, "larger playing surface")
    add("dual_start_ui", "Dual start" in app, "dual-row range")
    add("journal_off_note_path", "queuePersist" in app, "idb flush after onset")
    add("dev_label", "Development sound" in app, "pending identity")
    add("panic_always", 'className="panic"' in app, "panic in header")

    engine_files = list((ROOT / "src" / "engine").glob("*.ts"))
    react_hits = [p.name for p in engine_files if "from \"react\"" in p.read_text(encoding="utf-8") or "from 'react'" in p.read_text(encoding="utf-8")]
    add("engine_no_react", not react_hits, ",".join(react_hits) or "clean")

    sw = read("public/sw.js")
    add("sw_html_network_first", 'req.mode === "navigate"' in sw and "fetch(req)" in sw, "html fetch first")

    ptr = read("src/input/pointers.ts")
    add("glissando", "steps" in ptr and "applyPoint" in ptr, "glide interpolation")

    surface = ROOT / "src" / "input" / "surface.ts"
    add("surface_helpers", surface.exists(), "cached origin helpers")

    geo = read("src/ui/geometry.ts")
    add("traversed_keys_helper", "export function traversedKeys" in geo, "geometry path")

    code, out = run(["npm", "run", "build"], timeout=90)
    add("build", code == 0, "pass" if code == 0 else out[-400:])

    if os.environ.get("QUALITY_BROWSER") == "1":
        code, out = run(["env", "PW_CHANNEL=chrome", "npx", "playwright", "test", "--reporter=line"], timeout=240)
        add("playwright", code == 0, "pass" if code == 0 else out[-400:])

    passed = sum(1 for c in checks if c["ok"])
    total = len(checks)
    score = round(100.0 * passed / total, 3) if total else 0.0
    report = {"passed": passed, "total": total, "score": score, "checks": checks}
    print(json.dumps(report, indent=2))
    return 0 if score >= 99.0 else 1


if __name__ == "__main__":
    sys.exit(main())
