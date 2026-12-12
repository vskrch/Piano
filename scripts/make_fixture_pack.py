#!/usr/bin/env python3
"""Generate a stereo sine fixture pack for pipeline tests. Not a piano."""
from __future__ import annotations

import hashlib
import json
import math
import struct
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "packs" / "fixture-sine"
RATE = 48000


def write_wav(path: Path, freq: float, seconds: float = 0.4) -> None:
    n = int(RATE * seconds)
    frames = bytearray()
    for i in range(n):
        env = min(1.0, i / 200) * max(0.0, 1.0 - (i / n) * 0.15)
        s = env * 0.2 * math.sin(2 * math.pi * freq * i / RATE)
        v = int(max(-1, min(1, s)) * 32767)
        frames += struct.pack("<hh", v, int(v * 0.85))
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(frames)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def midi_hz(n: int) -> float:
    return 440.0 * (2 ** ((n - 69) / 12))


def main() -> None:
    samples = OUT / "samples"
    assets = {}
    zones = []
    for key in range(36, 97):
        name = f"k{key}.wav"
        path = samples / name
        write_wav(path, midi_hz(key))
        digest = sha256(path)
        assets[name] = {
            "sha256": digest,
            "bytes": path.stat().st_size,
            "channels": 2,
            "sample_rate": RATE,
            "frames": int(RATE * 0.4),
        }
        zones.append(
            {
                "id": f"atk-{key}",
                "asset": name,
                "lokey": key,
                "hikey": key,
                "lovel": 1,
                "hivel": 63,
                "root": key,
                "cents": 0,
                "gain_db": 0,
                "amp_veltrack": 100,
                "release_sec": 0.08,
                "rt_decay": 0,
                "pitch_keytrack": 100,
                "trigger": "attack",
                "loop_start": None,
                "loop_end": None,
                "offset": 0,
            }
        )
        # louder layer
        name2 = f"k{key}b.wav"
        path2 = samples / name2
        write_wav(path2, midi_hz(key), 0.45)
        digest2 = sha256(path2)
        assets[name2] = {
            "sha256": digest2,
            "bytes": path2.stat().st_size,
            "channels": 2,
            "sample_rate": RATE,
            "frames": int(RATE * 0.45),
        }
        zones.append(
            {
                "id": f"atk-{key}-b",
                "asset": name2,
                "lokey": key,
                "hikey": key,
                "lovel": 64,
                "hivel": 127,
                "root": key,
                "cents": 0,
                "gain_db": 0,
                "amp_veltrack": 100,
                "release_sec": 0.08,
                "rt_decay": 0,
                "pitch_keytrack": 100,
                "trigger": "attack",
                "loop_start": None,
                "loop_end": None,
                "offset": 0,
            }
        )
    manifest = {
        "pack_id": "fixture-sine",
        "version": "1",
        "provider": "generated-fixture",
        "grant": "pipeline-only",
        "development_only": True,
        "label": "Pipeline fixture • not a piano",
        "key_range": [36, 96],
        "assets": assets,
        "zones": zones,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print("fixture", OUT)


if __name__ == "__main__":
    main()
