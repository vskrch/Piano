"""Build Piano61's compact CC BY Salamander pack from the local S05 pack."""
import hashlib
import json
import re
import subprocess
import wave
from itertools import groupby
from pathlib import Path
from tempfile import TemporaryDirectory
from convert_sfz import parse_key

SOURCE = Path("public/packs/dev-grand")
OUTPUT = Path("public/packs/practice-grand")


def main():
    original = json.loads((SOURCE / "manifest.json").read_text())
    if original["pack_id"] != "salamander-dev-compact" or not original["grant"].startswith("CC-BY-3.0-Salamander"):
        raise ValueError("Expected the attributed S05 Salamander pack")
    low, high = original["key_range"]
    zones = [z for z in original["zones"] if z["lokey"] <= high and z["hikey"] >= low]
    attacks = sorted(
        (z for z in zones if z["trigger"] == "attack"),
        key=lambda z: (z["root"], z["lovel"]),
    )
    selected = []
    for _, group in groupby(attacks, key=lambda z: z["root"]):
        layers = list(group)
        if len(layers) != 8:
            raise ValueError("Expected eight S05 attack layers per root")
        for index, representative in zip(range(0, 8, 2), (0, 3, 5, 7)):
            selected.append(dict(layers[representative], lovel=layers[index]["lovel"], hivel=layers[index + 1]["hivel"]))
    selected.extend(z for z in zones if z["trigger"] == "release")
    assets = {}
    names = {}
    sample_dir = OUTPUT / "samples"
    sample_dir.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as staging:
        clip = Path(staging) / "clip.wav"
        for zone in selected:
            source_name = zone["asset"]
            meta = original["assets"][source_name]
            filename = Path(meta["source"]).name
            pitch = re.fullmatch(r"(?:harm(?:L|S|V3))?([A-G][#b]?\d+)(?:v\d+)?\.wav", filename)
            if pitch:
                # The original S05 C4 zones used B3 as the recording's root.
                zone["root"] = parse_key(pitch[1])
            if source_name not in names:
                sample = SOURCE / "samples" / source_name
                if hashlib.sha256(sample.read_bytes()).hexdigest() != meta["sha256"]:
                    raise ValueError(f"S05 sample checksum mismatch: {source_name}")
                length = 0.42 if zone["trigger"] == "release" else (4 if zone["root"] < 55 else 3)
                duration = min(length, meta["frames"] / meta["sample_rate"])
                fade = min(0.6 if zone["trigger"] == "attack" else 0.07, duration / 2)
                subprocess.run([
                    "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(sample),
                    "-t", str(duration), "-af", f"afade=t=out:st={duration - fade}:d={fade}",
                    "-ar", "32000", "-c:a", "pcm_s16le", "-map_metadata", "-1", str(clip),
                ], check=True)
                data = clip.read_bytes()
                digest = hashlib.sha256(data).hexdigest()
                name = f"{digest[:16]}.wav"
                with wave.open(str(clip), "rb") as wav:
                    assets[name] = {
                        "sha256": digest, "bytes": len(data), "channels": wav.getnchannels(),
                        "sample_rate": wav.getframerate(), "frames": wav.getnframes(),
                        "source": meta["source"],
                    }
                (sample_dir / name).write_bytes(data)
                names[source_name] = name
            if zone["loop_start"] is not None or zone["loop_end"] is not None or zone["offset"]:
                raise ValueError("Expected unlooped, zero-offset S05 samples")
            zone["asset"] = names[source_name]
    manifest = dict(
        original, pack_id="salamander-practice-grand", version="1",
        label="Development sound • Salamander Grand",
        grant="CC-BY-3.0-Salamander", assets=assets, zones=selected,
    )
    manifest.pop("manifest_sha256", None)
    manifest["manifest_sha256"] = hashlib.sha256((json.dumps(manifest, indent=2) + "\n").encode()).hexdigest()
    (OUTPUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
