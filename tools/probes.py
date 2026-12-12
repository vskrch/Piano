#!/usr/bin/env python3
"""Generate dry/factory comparison probe cases. Stimuli only."""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
KEYS = list(range(36, 97))
VELS = [1, 32, 64, 96, 127]
COMPACT_KEYS = [36, 48, 60, 69, 72, 84, 96]


def rows(full: bool) -> list[dict]:
    keys = KEYS if full else COMPACT_KEYS
    vels = list(range(1, 128)) if full else VELS
    out = []
    n = 0
    for dry in (1, 0):
        for pedal in (0, 1):
            for hold in ("short", "long"):
                for key in keys:
                    for vel in vels:
                        n += 1
                        hold_ms = 120 if hold == "short" else 1500
                        out.append(
                            {
                                "id": f"P{n:07d}",
                                "voice": "001",
                                "key": key,
                                "velocity": vel,
                                "dry": dry,
                                "pedal": pedal,
                                "hold": hold,
                                "attack_ms": 0,
                                "hold_ms": hold_ms,
                                "pedal_up_ms": hold_ms + 200 if pedal else "",
                            }
                        )
    return out


def write_csv(path: Path, data: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(data[0].keys()))
        w.writeheader()
        w.writerows(data)


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--full", action="store_true")
    p.add_argument("--out", default=str(ROOT / "qa" / "probes.csv"))
    args = p.parse_args()
    data = rows(args.full)
    write_csv(Path(args.out), data)
    if args.full:
        # eight partitions
        size = (len(data) + 7) // 8
        for i in range(8):
            part = data[i * size : (i + 1) * size]
            if part:
                write_csv(ROOT / "qa" / f"probes-part-{i+1}.csv", part)
    print(f"wrote {len(data)} cases -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
