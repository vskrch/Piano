#!/usr/bin/env python3
"""Convert a bounded SFZ subset to a Piano61 pack manifest.

Fails on path traversal, unknown opcodes, missing velocity coverage, and overlaps.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
import wave
from pathlib import Path

ALLOWED = {
    "sample",
    "lokey",
    "hikey",
    "lovel",
    "hivel",
    "pitch_keycenter",
    "tune",
    "volume",
    "amp_veltrack",
    "ampeg_release",
    "trigger",
    "rt_decay",
    "pitch_keytrack",
    "group",
    "on_locc64",
    "on_hicc64",
    "off_by",
    "lorand",
    "hirand",
    "loop_mode",
    "loop_start",
    "loop_end",
    "offset",
}

NOTE_NAMES = {
    "c": 0,
    "c#": 1,
    "db": 1,
    "d": 2,
    "d#": 3,
    "eb": 3,
    "e": 4,
    "f": 5,
    "f#": 6,
    "gb": 6,
    "g": 7,
    "g#": 8,
    "ab": 8,
    "a": 9,
    "a#": 10,
    "bb": 10,
    "b": 11,
}


class ConvertError(Exception):
    pass


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_key(value: str) -> int:
    value = value.strip()
    if re.fullmatch(r"-?\d+", value):
        return int(value)
    m = re.fullmatch(r"([A-Ga-g])([#b]?)(-?\d+)", value)
    if not m:
        raise ConvertError(f"bad key {value}")
    name = (m.group(1) + m.group(2)).lower()
    octave = int(m.group(3))
    return 12 * (octave + 1) + NOTE_NAMES[name]


def parse_sfz(path: Path) -> list[dict]:
    text = path.read_text(encoding="utf-8", errors="replace")
    group: dict = {}
    regions: list[dict] = []
    current: dict | None = None
    mode = None
    for raw in text.splitlines():
        line = raw.split("//", 1)[0].strip()
        if not line:
            continue
        if line.startswith("<group>"):
            mode = "group"
            group = {}
            current = group
            line = line[len("<group>") :].strip()
        elif line.startswith("<region>"):
            mode = "region"
            current = dict(group)
            regions.append(current)
            line = line[len("<region>") :].strip()
        if current is None:
            if line:
                raise ConvertError(f"opcode outside group/region: {line}")
            continue
        if not line:
            continue
        for token in re.findall(r"([A-Za-z0-9_]+)=([^\s]+)", line):
            key, val = token
            if key not in ALLOWED:
                raise ConvertError(f"unsupported opcode {key} in {path.name}")
            current[key] = val
    if not regions:
        raise ConvertError("no regions")
    return regions


def wav_info(path: Path) -> dict:
    with wave.open(str(path), "rb") as w:
        return {
            "channels": w.getnchannels(),
            "sampwidth": w.getsampwidth(),
            "sample_rate": w.getframerate(),
            "frames": w.getnframes(),
        }


def safe_sample(root: Path, rel: str) -> Path:
    rel = rel.replace("\\", "/")
    if rel.startswith("/") or ".." in Path(rel).parts:
        raise ConvertError(f"path traversal rejected: {rel}")
    path = (root / rel).resolve()
    if root.resolve() not in path.parents and path != root.resolve():
        raise ConvertError(f"path escape rejected: {rel}")
    if not path.is_file():
        raise ConvertError(f"missing sample {rel}")
    return path


def coverage(zones: list[dict], key_lo: int, key_hi: int) -> None:
    playable = [z for z in zones if z["trigger"] == "attack"]
    for key in range(key_lo, key_hi + 1):
        for vel in range(1, 128):
            hits = [
                z
                for z in playable
                if z["lokey"] <= key <= z["hikey"] and z["lovel"] <= vel <= z["hivel"]
            ]
            if not hits:
                raise ConvertError(f"missing velocity/key coverage key={key} vel={vel}")
            if len(hits) > 1:
                raise ConvertError(f"ambiguous overlap key={key} vel={vel} n={len(hits)}")


def convert(
    sfz: Path,
    out_dir: Path,
    *,
    pack_id: str,
    version: str,
    key_lo: int,
    key_hi: int,
    compact_layers: list[int] | None,
    copy_samples: bool,
) -> dict:
    regions = parse_sfz(sfz)
    root = sfz.parent
    assets = {}
    zones = []
    for i, reg in enumerate(regions):
        sample_rel = reg.get("sample")
        if not sample_rel:
            raise ConvertError("region missing sample")
        sample_path = safe_sample(root, sample_rel)
        info = wav_info(sample_path)
        digest = sha256_file(sample_path)
        asset_name = f"{digest[:16]}.wav"
        assets[asset_name] = {
            "sha256": digest,
            "bytes": sample_path.stat().st_size,
            "channels": info["channels"],
            "sample_rate": info["sample_rate"],
            "frames": info["frames"],
            "source": sample_rel.replace("\\", "/"),
        }
        trigger = reg.get("trigger", "attack")
        if trigger not in {"attack", "release", "first", "legato"}:
            raise ConvertError(f"unsupported trigger {trigger}")
        lokey = parse_key(reg.get("lokey", "0"))
        hikey = parse_key(reg.get("hikey", "127"))
        lovel = int(reg.get("lovel", "1"))
        hivel = int(reg.get("hivel", "127"))
        if compact_layers and trigger == "attack":
            # Keep only selected velocity-layer indices encoded in filenames like A0v8.wav
            m = re.search(r"v(\d+)\.wav$", sample_path.name, re.I)
            if m and int(m.group(1)) not in compact_layers:
                continue
        loop_start = int(reg["loop_start"]) if "loop_start" in reg else None
        loop_end = int(reg["loop_end"]) if "loop_end" in reg else None
        if loop_start is not None and loop_end is not None and not (0 <= loop_start < loop_end <= info["frames"]):
            raise ConvertError(f"bad loop {sample_rel}")
        zones.append(
            {
                "id": f"z{i:04d}",
                "asset": asset_name,
                "lokey": lokey,
                "hikey": hikey,
                "lovel": lovel,
                "hivel": hivel,
                "root": parse_key(reg.get("pitch_keycenter", str(lokey))),
                "cents": float(reg.get("tune", "0")),
                "gain_db": float(reg.get("volume", "0")),
                "amp_veltrack": float(reg.get("amp_veltrack", "100")),
                "release_sec": float(reg.get("ampeg_release", "0.4")),
                "rt_decay": float(reg.get("rt_decay", "0")),
                "pitch_keytrack": float(reg.get("pitch_keytrack", "100")),
                "trigger": "release" if trigger == "release" else "attack",
                "loop_start": loop_start,
                "loop_end": loop_end,
                "offset": int(reg.get("offset", "0")),
                "cc64_lo": int(reg["on_locc64"]) if "on_locc64" in reg else None,
                "cc64_hi": int(reg["on_hicc64"]) if "on_hicc64" in reg else None,
            }
        )
    if compact_layers:
        # Expand remaining attack layers so every velocity still resolves.
        attack = [z for z in zones if z["trigger"] == "attack" and z["lokey"] >= 0]
        by_keyspan: dict[tuple[int, int], list[dict]] = {}
        for z in attack:
            by_keyspan.setdefault((z["lokey"], z["hikey"]), []).append(z)
        for span, group in by_keyspan.items():
            group.sort(key=lambda z: z["lovel"])
            if not group:
                continue
            group[0]["lovel"] = 1
            for a, b in zip(group, group[1:]):
                mid = (a["hivel"] + b["lovel"]) // 2
                a["hivel"] = mid
                b["lovel"] = mid + 1
            group[-1]["hivel"] = 127
    coverage([z for z in zones if z["lokey"] >= 0], key_lo, key_hi)
    out_dir.mkdir(parents=True, exist_ok=True)
    sample_dir = out_dir / "samples"
    sample_dir.mkdir(exist_ok=True)
    if copy_samples:
        for name, meta in assets.items():
            src = safe_sample(root, meta["source"])
            dst = sample_dir / name
            if not dst.exists() or sha256_file(dst) != meta["sha256"]:
                shutil.copy2(src, dst)
    used = {z["asset"] for z in zones}
    assets = {k: v for k, v in assets.items() if k in used}
    manifest = {
        "pack_id": pack_id,
        "version": version,
        "provider": "independent-development",
        "grant": "CC-BY-3.0-Salamander-or-declared",
        "development_only": True,
        "label": "Development sound • reference match pending",
        "key_range": [key_lo, key_hi],
        "assets": assets,
        "zones": zones,
    }
    man_path = out_dir / "manifest.json"
    man_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    manifest["manifest_sha256"] = sha256_file(man_path)
    man_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("sfz")
    p.add_argument("out")
    p.add_argument("--pack-id", default="dev-grand")
    p.add_argument("--version", default="1")
    p.add_argument("--key-lo", type=int, default=36)
    p.add_argument("--key-hi", type=int, default=96)
    p.add_argument("--compact", default="")
    p.add_argument("--no-copy", action="store_true")
    args = p.parse_args()
    layers = [int(x) for x in args.compact.split(",") if x.strip()] or None
    try:
        man = convert(
            Path(args.sfz),
            Path(args.out),
            pack_id=args.pack_id,
            version=args.version,
            key_lo=args.key_lo,
            key_hi=args.key_hi,
            compact_layers=layers,
            copy_samples=not args.no_copy,
        )
    except ConvertError as exc:
        print(f"CONVERT FAIL: {exc}", file=sys.stderr)
        return 1
    print(json.dumps({"zones": len(man["zones"]), "assets": len(man["assets"]), "pack": man["pack_id"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
