#!/usr/bin/env python3
"""Measure development-pack coverage, seam RMS deltas, and decoded memory."""
from __future__ import annotations

import json
import math
import struct
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "public" / "packs" / "dev-grand"
OUT = ROOT / "docs" / "evidence" / "S05-pack.md"


def wav_rms(path: Path, frames: int = 2048) -> float:
    with wave.open(str(path), "rb") as wf:
        nch = wf.getnchannels()
        sw = wf.getsampwidth()
        n = min(frames, wf.getnframes())
        raw = wf.readframes(n)
    if sw != 2 or n == 0:
        return 0.0
    samples = struct.unpack("<" + "h" * (len(raw) // 2), raw)
    acc = 0.0
    count = 0
    for i in range(0, len(samples), nch):
        v = samples[i] / 32768.0
        acc += v * v
        count += 1
    return math.sqrt(acc / max(1, count))


def resolve_attack(zones, key: int, vel: int):
    hits = [
        z
        for z in zones
        if z["trigger"] == "attack"
        and z["lokey"] >= 0
        and z["lokey"] <= key <= z["hikey"]
        and z["lovel"] <= vel <= z["hivel"]
    ]
    if len(hits) != 1:
        raise SystemExit(f"resolve key={key} vel={vel} hits={len(hits)}")
    return hits[0]


def main() -> int:
    man_path = PACK / "manifest.json"
    if not man_path.exists():
        print("dev-grand pack missing", file=sys.stderr)
        return 2
    man = json.loads(man_path.read_text())
    zones = man["zones"]
    assets = man["assets"]
    encoded = 0
    decoded = 0
    looped = 0
    for meta in assets.values():
        encoded += int(meta["bytes"])
        decoded += int(meta["frames"]) * int(meta["channels"]) * 4
    for z in zones:
        if z.get("loop_start") is not None and z.get("loop_end") is not None:
            looped += 1
    uncovered = []
    for key in range(36, 97):
        for vel in (1, 32, 64, 96, 127):
            try:
                resolve_attack(zones, key, vel)
            except SystemExit:
                uncovered.append((key, vel))
    seams = []
    for key in range(36, 96):
        a = resolve_attack(zones, key, 96)
        b = resolve_attack(zones, key + 1, 96)
        ra = wav_rms(PACK / "samples" / a["asset"])
        rb = wav_rms(PACK / "samples" / b["asset"])
        delta = 20 * math.log10(max(rb, 1e-12) / max(ra, 1e-12))
        seams.append((key, key + 1, a["asset"], b["asset"], delta, a["asset"] == b["asset"]))
    max_abs = max(abs(s[4]) for s in seams)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# S05 development pack measurements",
        "",
        f"Pack: `{man['pack_id']}` `{man['version']}`",
        f"Label: {man['label']}",
        f"Development only: {man['development_only']}",
        f"Assets: {len(assets)} zones: {len(zones)} looped zones: {looped}",
        f"Encoded bytes: {encoded} ({encoded / 1e6:.1f} MB)",
        f"Decoded Float32 estimate: {decoded} ({decoded / 1e6:.1f} MB)",
        f"Uncovered key/velocity pairs: {len(uncovered)}",
        f"Max adjacent-key RMS delta at vel 96: {max_abs:.2f} dB",
        "Seam listening: not performed. No physical iPad. Desktop measurement only.",
        "Independent stimulus is labeled development, not Yamaha 001.",
        "",
        "| left | right | same sample | delta dB |",
        "|---:|---:|---|---:|",
    ]
    for left, right, _a, _b, delta, same in seams:
        lines.append(f"| {left} | {right} | {same} | {delta:.2f} |")
    OUT.write_text("\n".join(lines) + "\n")
    print(OUT)
    print(f"encoded_mb={encoded/1e6:.1f} decoded_mb={decoded/1e6:.1f} uncovered={len(uncovered)} max_seam_db={max_abs:.2f}")
    return 0 if not uncovered else 1


if __name__ == "__main__":
    raise SystemExit(main())
