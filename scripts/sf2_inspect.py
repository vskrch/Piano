#!/usr/bin/env python3
"""Inspect a SoundFont 2 file and print preset/instrument/sample summary."""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path


def chunks(data: bytes, start: int, end: int):
    i = start
    while i + 8 <= end:
        cid = data[i : i + 4]
        size = struct.unpack_from("<I", data, i + 4)[0]
        payload = i + 8
        yield cid, payload, size
        i = payload + size + (size & 1)


def parse(path: Path) -> dict:
    data = path.read_bytes()
    if data[0:4] != b"RIFF" or data[8:12] != b"sfbk":
        raise SystemExit("not sfbk")
    info = {}
    smpl = None
    pdta = {}
    riff_size = struct.unpack_from("<I", data, 4)[0]
    for cid, payload, size in chunks(data, 12, 8 + riff_size):
        if cid != b"LIST":
            continue
        kind = data[payload : payload + 4]
        inner_end = payload + size
        if kind == b"INFO":
            for icid, ip, isz in chunks(data, payload + 4, inner_end):
                info[icid.decode("ascii", "replace")] = data[ip : ip + isz].split(b"\x00", 1)[0].decode("latin1", "replace")
        elif kind == b"sdta":
            for icid, ip, isz in chunks(data, payload + 4, inner_end):
                if icid == b"smpl":
                    smpl = (ip, isz)
        elif kind == b"pdta":
            for icid, ip, isz in chunks(data, payload + 4, inner_end):
                pdta[icid] = (ip, isz)
    def recs(name: bytes, fmt: str, size: int):
        ip, isz = pdta[name]
        n = isz // size
        out = []
        for i in range(n):
            out.append(struct.unpack_from(fmt, data, ip + i * size))
        return out

    phdr = recs(b"phdr", "<20sHHHIII", 38)
    pbag = recs(b"pbag", "<HH", 4)
    pgen = recs(b"pgen", "<HH", 4)
    inst = recs(b"inst", "<20sH", 22)
    ibag = recs(b"ibag", "<HH", 4)
    igen = recs(b"igen", "<HH", 4)
    shdr = recs(b"shdr", "<20sIIIIIBbHH", 46)
    presets = []
    for i, (name, preset, bank, bagndx, lib, genre, morph) in enumerate(phdr[:-1]):
        presets.append(
            {
                "name": name.split(b"\x00", 1)[0].decode("latin1"),
                "preset": preset,
                "bank": bank,
                "bag": bagndx,
            }
        )
    samples = []
    for rec in shdr[:-1]:
        name, start, end, ls, le, rate, pitch, corr, link, stype = rec
        samples.append(
            {
                "name": name.split(b"\x00", 1)[0].decode("latin1"),
                "start": start,
                "end": end,
                "loop": [ls, le],
                "rate": rate,
                "pitch": pitch,
                "corr": corr,
                "link": link,
                "type": stype,
                "frames": end - start,
            }
        )
    return {
        "path": str(path),
        "info": info,
        "smpl_bytes": smpl[1] if smpl else 0,
        "preset_count": len(presets),
        "instrument_count": max(0, len(inst) - 1),
        "sample_count": len(samples),
        "presets": presets[:12],
        "samples_head": samples[:8],
        "sample_types": sorted({s["type"] for s in samples}),
        "rates": sorted({s["rate"] for s in samples}),
        "pitch_range": [min(s["pitch"] for s in samples), max(s["pitch"] for s in samples)] if samples else None,
    }


if __name__ == "__main__":
    print(json.dumps(parse(Path(sys.argv[1])), indent=2))
