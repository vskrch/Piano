#!/usr/bin/env python3
"""Exact PCM equality. Exit 0 only for equal nonempty sample data."""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
import wave
from pathlib import Path


def read_wav(path: Path) -> tuple[dict, bytes]:
    with wave.open(str(path), "rb") as w:
        meta = {
            "channels": w.getnchannels(),
            "sampwidth": w.getsampwidth(),
            "framerate": w.getframerate(),
            "nframes": w.getnframes(),
            "comptype": w.getcomptype(),
        }
        pcm = w.readframes(w.getnframes())
    return meta, pcm


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def first_mismatch(a: bytes, b: bytes, sampwidth: int) -> dict | None:
    n = min(len(a), len(b))
    step = sampwidth
    for i in range(0, n - n % step, step):
        if a[i : i + step] != b[i : i + step]:
            if sampwidth == 2:
                va = struct.unpack_from("<h", a, i)[0]
                vb = struct.unpack_from("<h", b, i)[0]
            elif sampwidth == 3:
                def s24(buf: bytes, off: int) -> int:
                    v = int.from_bytes(buf[off : off + 3], "little", signed=False)
                    return v - 0x1000000 if v & 0x800000 else v

                va, vb = s24(a, i), s24(b, i)
            else:
                va = int.from_bytes(a[i : i + step], "little", signed=True)
                vb = int.from_bytes(b[i : i + step], "little", signed=True)
            return {"byte_offset": i, "sample_index": i // sampwidth, "a": va, "b": vb, "abs_error": abs(va - vb)}
    if len(a) != len(b):
        return {"byte_offset": n, "sample_index": n // sampwidth, "length_a": len(a), "length_b": len(b)}
    return None


def compare(ref: Path, cand: Path) -> dict:
    meta_a, pcm_a = read_wav(ref)
    meta_b, pcm_b = read_wav(cand)
    report = {
        "reference": str(ref),
        "candidate": str(cand),
        "reference_file_sha256": sha256(ref.read_bytes()),
        "candidate_file_sha256": sha256(cand.read_bytes()),
        "reference_pcm_sha256": sha256(pcm_a),
        "candidate_pcm_sha256": sha256(pcm_b),
        "reference_meta": meta_a,
        "candidate_meta": meta_b,
        "equal": False,
        "reason": "",
    }
    if not pcm_a or not pcm_b:
        report["reason"] = "empty_pcm"
        return report
    for key in ("channels", "sampwidth", "framerate"):
        if meta_a[key] != meta_b[key]:
            report["reason"] = f"format_mismatch_{key}"
            return report
    mm = first_mismatch(pcm_a, pcm_b, meta_a["sampwidth"])
    if mm:
        report["reason"] = "pcm_mismatch"
        report["first_mismatch"] = mm
        # max error scan
        step = meta_a["sampwidth"]
        max_err = 0
        n = min(len(pcm_a), len(pcm_b))
        if step == 2:
            for i in range(0, n - n % 2, 2):
                va = struct.unpack_from("<h", pcm_a, i)[0]
                vb = struct.unpack_from("<h", pcm_b, i)[0]
                max_err = max(max_err, abs(va - vb))
        report["max_abs_error"] = max_err
        return report
    report["equal"] = True
    report["reason"] = "equal_nonempty_pcm"
    report["max_abs_error"] = 0
    return report


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("reference")
    p.add_argument("candidate")
    p.add_argument("--json-out")
    args = p.parse_args()
    report = compare(Path(args.reference), Path(args.candidate))
    text = json.dumps(report, indent=2)
    print(text)
    if args.json_out:
        Path(args.json_out).write_text(text + "\n", encoding="utf-8")
    return 0 if report["equal"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
