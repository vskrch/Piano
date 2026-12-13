#!/usr/bin/env python3
"""Export the Song Lab vocal models to Piano61's fp16 weight format, with parity fixtures.

Dev-only. Each subcommand needs only its own framework:

  spleeter  needs tensorflow; --checkpoint is the `model` prefix inside Deezer's official
            2stems release (https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz).
  crepe     needs torch; --weights is torchcrepe's packaged tiny.pth (MIT, converted from marl/crepe).

Output: public/models/<name>/{model.json, weights.bin} and tests/fixtures/<name>-parity.json.
The fixtures hold reference-framework outputs for a deterministic input, so the TypeScript
forward pass is checked against TensorFlow / PyTorch rather than against itself.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BN_EPS = 1e-3


def write_model(name: str, tensors: dict[str, np.ndarray], meta: dict) -> None:
    out = ROOT / "public" / "models" / name
    out.mkdir(parents=True, exist_ok=True)
    blob = bytearray()
    index = {}
    for key, value in tensors.items():
        half = np.ascontiguousarray(value, dtype="<f2")
        if not np.all(np.isfinite(half)):
            raise ValueError(f"{key} does not fit in float16")
        index[key] = {"shape": list(value.shape), "offset": len(blob) // 2}
        blob += half.tobytes()
    (out / "weights.bin").write_bytes(bytes(blob))
    manifest = {"format": 1, "dtype": "float16", "bytes": len(blob),
                "sha256": hashlib.sha256(blob).hexdigest(), **meta, "tensors": index}
    (out / "model.json").write_text(json.dumps(manifest, indent=1) + "\n")
    print(f"{name}: {len(index)} tensors, {len(blob) / 1e6:.1f} MB")


def fold_bn(gamma, beta, mean, var):
    scale = gamma / np.sqrt(var + BN_EPS)
    return scale.astype(np.float32), (beta - mean * scale).astype(np.float32)


def parity_input_spleeter(frames: int, bins: int) -> np.ndarray:
    """Deterministic magnitude spectrogram; tests/unit/songModels.test.ts builds the same array."""
    t = np.arange(frames, dtype=np.float64)[:, None]
    f = np.arange(bins, dtype=np.float64)[None, :]
    mag = 6 * np.abs(np.sin(0.37 * t + 0.011 * f ** 1.3)) * np.exp(-f / 180) + 0.2 * np.abs(np.cos(0.05 * t * f / 64))
    return mag.astype(np.float32)


def export_spleeter(checkpoint: str) -> None:
    import tensorflow as tf

    reader = tf.train.load_checkpoint(checkpoint)
    get = lambda key: reader.get_tensor(key).astype(np.float32)
    sfx = lambda i: "" if i == 0 else f"_{i}"
    bn = lambda i: fold_bn(*(get(f"batch_normalization{sfx(i)}/{p}") for p in ("gamma", "beta", "moving_mean", "moving_variance")))
    # The 2stems graph builds the vocals U-Net first: conv2d..conv2d_6, conv2d_transpose..conv2d_transpose_5,
    # batch_normalization..batch_normalization_11. Encoder BN 5 feeds nothing (the decoder starts from conv 5).
    tensors = {}
    for layer in range(6):
        tensors[f"enc{layer}.kernel"] = get(f"conv2d{sfx(layer)}/kernel")
        tensors[f"enc{layer}.bias"] = get(f"conv2d{sfx(layer)}/bias")
        if layer < 5:
            tensors[f"enc{layer}.scale"], tensors[f"enc{layer}.shift"] = bn(layer)
    for layer in range(6):
        tensors[f"dec{layer}.kernel"] = get(f"conv2d_transpose{sfx(layer)}/kernel")
        tensors[f"dec{layer}.bias"] = get(f"conv2d_transpose{sfx(layer)}/bias")
        tensors[f"dec{layer}.scale"], tensors[f"dec{layer}.shift"] = bn(6 + layer)
    tensors["out.kernel"] = get("conv2d_6/kernel")
    tensors["out.bias"] = get("conv2d_6/bias")
    write_model("spleeter-vocals-1", tensors, {
        "name": "Spleeter 2stems vocals U-Net",
        "source": "https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz",
        "license": "MIT",
    })

    # Reference forward with TensorFlow's own conv2d_transpose on the exported (fp16-rounded) weights.
    w = {k: tf.constant(v.astype(np.float16).astype(np.float32)) for k, v in tensors.items()}
    frames, bins = 64, 512
    mag = parity_input_spleeter(frames, bins)
    x = tf.constant(np.stack([mag, mag], -1)[None])
    convs, h = [], x
    for layer in range(6):
        c = tf.nn.conv2d(h, w[f"enc{layer}.kernel"], 2, "SAME") + w[f"enc{layer}.bias"]
        convs.append(c)
        if layer < 5:
            h = tf.nn.leaky_relu(c * w[f"enc{layer}.scale"] + w[f"enc{layer}.shift"], 0.2)
    h = convs[5]
    for layer in range(6):
        k = w[f"dec{layer}.kernel"]
        shape = [1, h.shape[1] * 2, h.shape[2] * 2, k.shape[2]]
        h = tf.nn.relu(tf.nn.conv2d_transpose(h, k, shape, 2, "SAME") + w[f"dec{layer}.bias"])
        h = h * w[f"dec{layer}.scale"] + w[f"dec{layer}.shift"]
        if layer < 5:
            h = tf.concat([convs[4 - layer], h], -1)
    mask = tf.sigmoid(tf.nn.conv2d(h, w["out.kernel"], 1, "SAME", dilations=2) + w["out.bias"]).numpy()[0].mean(-1)
    rng = np.random.default_rng(7)
    picks = [(int(t), int(f)) for t, f in zip(rng.integers(0, frames, 256), rng.integers(0, bins, 256))]
    fixture = {"frames": frames, "bins": bins, "meanMask": float(mask.mean()),
               "samples": [[t, f, float(mask[t, f])] for t, f in picks]}
    (ROOT / "tests" / "fixtures" / "spleeter-vocals-parity.json").write_text(json.dumps(fixture) + "\n")


def parity_frames_crepe() -> np.ndarray:
    """Three deterministic 1024-sample frames at 16 kHz: a sung-like tone, a bright tone and noise-free silence + tone."""
    t = np.arange(1024, dtype=np.float64) / 16000
    frames = []
    for hz in (196.0, 311.13, 523.25):
        x = sum((0.8 ** k) * np.sin(2 * math.pi * hz * (k + 1) * t + 0.3 * k) for k in range(6))
        frames.append(x)
    return np.array(frames, dtype=np.float32)


def export_crepe(weights: str) -> None:
    import torch

    state = torch.load(weights, map_location="cpu")
    get = lambda key: state[key].numpy().astype(np.float32)
    tensors = {}
    for i in range(1, 7):
        # torch [out, in, kh, 1] -> TF.js conv2d [kh, 1, in, out]
        tensors[f"conv{i}.kernel"] = get(f"conv{i}.weight").transpose(2, 3, 1, 0)
        tensors[f"conv{i}.bias"] = get(f"conv{i}.bias")
        tensors[f"conv{i}.scale"], tensors[f"conv{i}.shift"] = fold_bn(
            get(f"conv{i}_BN.weight"), get(f"conv{i}_BN.bias"), get(f"conv{i}_BN.running_mean"), get(f"conv{i}_BN.running_var"))
    tensors["dense.kernel"] = get("classifier.weight").T
    tensors["dense.bias"] = get("classifier.bias")
    write_model("crepe-tiny-1", tensors, {
        "name": "CREPE tiny pitch tracker",
        "source": "https://github.com/maxrmorrison/torchcrepe (torchcrepe/assets/tiny.pth, converted from https://github.com/marl/crepe)",
        "license": "MIT",
    })

    # Reference forward in PyTorch on the exported (fp16-rounded) weights, mirroring torchcrepe.Crepe.
    w = {k: torch.tensor(v.astype(np.float16).astype(np.float32)) for k, v in tensors.items()}
    frames = parity_frames_crepe()
    x = torch.tensor(frames)
    x = (x - x.mean(1, keepdim=True)) / torch.clamp(x.std(1, keepdim=True), min=1e-10)
    h = x[:, None, :, None]
    for i in range(1, 7):
        k = w[f"conv{i}.kernel"].permute(3, 2, 0, 1)
        pad = (0, 0, 254, 254) if i == 1 else (0, 0, 31, 32)
        h = torch.nn.functional.conv2d(torch.nn.functional.pad(h, pad), k, w[f"conv{i}.bias"], stride=(4 if i == 1 else 1, 1))
        h = torch.relu(h) * w[f"conv{i}.scale"][None, :, None, None] + w[f"conv{i}.shift"][None, :, None, None]
        h = torch.nn.functional.max_pool2d(h, (2, 1), (2, 1))
    h = h.permute(0, 2, 1, 3).reshape(len(frames), -1)
    act = torch.sigmoid(h @ w["dense.kernel"] + w["dense.bias"]).numpy()
    fixture = {"hz": [196.0, 311.13, 523.25], "activations": [[round(float(v), 6) for v in row] for row in act]}
    (ROOT / "tests" / "fixtures" / "crepe-tiny-parity.json").write_text(json.dumps(fixture) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="model", required=True)
    sub.add_parser("spleeter").add_argument("--checkpoint", required=True)
    sub.add_parser("crepe").add_argument("--weights", required=True)
    args = parser.parse_args()
    if args.model == "spleeter":
        export_spleeter(args.checkpoint)
    else:
        export_crepe(args.weights)


if __name__ == "__main__":
    main()
