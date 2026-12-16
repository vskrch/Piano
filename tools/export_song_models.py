#!/usr/bin/env python3
"""Export the Song Lab vocal models to Piano61's fp16 weight format, with parity fixtures.

Dev-only. Each subcommand needs only its own framework:

  spleeter  needs tensorflow; --checkpoint is the `model` prefix inside Deezer's official
            2stems release (https://github.com/deezer/spleeter/releases/download/v1.4.0/2stems.tar.gz).
  crepe     needs torch; --weights is torchcrepe's packaged tiny.pth (MIT, converted from marl/crepe).
  demucs    needs torch, demucs, onnx, onnxruntime; exports the htdemucs_ft vocals specialist (Demucs v4,
            MIT, Meta) to ONNX with fp16-stored, fp32-computed weights. STFT/iSTFT stay outside the graph.
            --checkpoint (optional) is a local copy of the official .th file, else it is downloaded;
            --audio (optional) is a real-music wav: it enables the real-audio proofs P1 and P2.
  crepe-full  needs torch, torchcrepe, onnx, onnxruntime; exports the CREPE full pitch tracker (MIT, converted
            from marl/crepe) to ONNX with a dynamic batch axis and fp16-stored, fp32-computed weights.
            --weights is torchcrepe's packaged full.pth; --audio (optional) is a real vocals wav that
            enables the real-frame proofs.

Output: public/models/<name>/{model.json, weights.bin} and tests/fixtures/<name>-parity.json
(demucs: public/models/demucs-vocals-1/{manifest.json, model.onnx.partN, LICENSE, NOTICE.txt} and
tests/fixtures/demucs-vocals-parity.json; crepe-full: public/models/crepe-full-1/{manifest.json, model.onnx
(or model.onnx.partN above 45 MB), LICENSE, NOTICE.txt} and tests/fixtures/crepe-full-parity.json).
The fixtures hold reference-framework outputs for a deterministic input, so the TypeScript
forward pass is checked against TensorFlow / PyTorch rather than against itself.
"""
import argparse
import hashlib
import json
import math
import shutil
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BN_EPS = 1e-3
CREPE_BN_EPS = 0.0010000000474974513  # torchcrepe's batch-norm eps (float32 of 1e-3)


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


# ---------------------------------------------------------------------------------------------
# Demucs (htdemucs_ft vocals specialist) -> ONNX
# ---------------------------------------------------------------------------------------------
DEMUCS_DIR = "demucs-vocals-1"
DEMUCS_BAG = "htdemucs_ft"
DEMUCS_SR = 44100
DEMUCS_SEGMENT = 343980  # int(Fraction(39, 5) * 44100): the training length HTDemucs always runs at
DEMUCS_NFFT, DEMUCS_HOP = 4096, 1024
ONNX_PART_BYTES = 45_000_000  # GitHub warns above 50 MB
FOLD_MAX_ELEMS = 1 << 21  # largest input-independent tensor worth baking into the graph
FIXTURE_SECONDS, FIXTURE_STRIDE = 20, 32
STEREO_FIXTURE_SECONDS = 12
DEMUCS_CKPT_SHA256 = "f3cf25b222c4eed7cd49dd8b2c9597d50c18bd154090f7b919cfa5f93cf22c49"  # 04573f0d-f3cf25b2.th
MIN_SNR_DB = 40.0  # a proof below this aborts the export before anything ships
DOWNLOAD_TIMEOUT_S = 60  # per socket operation, not for the whole download


def sha256_of(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def snr_db(ref, test) -> float:
    ref, test = np.asarray(ref, np.float64), np.asarray(test, np.float64)
    return float(10 * np.log10(np.sum(ref ** 2) / max(np.sum((ref - test) ** 2), 1e-30)))


def load_vocals_model(checkpoint: str | None):
    """The htdemucs_ft sub-model whose bag weight for "vocals" is 1, its checkpoint file, and proof the bag adds nothing."""
    import tempfile
    import urllib.request

    import torch
    import yaml
    from demucs.pretrained import REMOTE_ROOT, _parse_remote_files, get_model
    from demucs.states import load_model

    bag = get_model(DEMUCS_BAG)
    vi = bag.sources.index("vocals")
    column = [row[vi] for row in bag.weights]
    (idx,) = [i for i, w in enumerate(column) if w == 1]
    assert sum(column) == 1, f"bag mixes several sub-models for vocals: {column}"  # so the bag divides by 1
    model = bag.models[idx].eval()
    sig = yaml.safe_load((REMOTE_ROOT / f"{DEMUCS_BAG}.yaml").read_text())["models"][idx]
    url = _parse_remote_files(REMOTE_ROOT / "files.txt")[sig]
    file = url.rsplit("/", 1)[1]

    with tempfile.TemporaryDirectory(prefix="demucs-ckpt-") as tmp:
        if checkpoint is None:  # the download is untrusted until its full sha256 matches the pinned one
            checkpoint = str(Path(tmp) / file)
            with urllib.request.urlopen(url, timeout=DOWNLOAD_TIMEOUT_S) as resp, open(checkpoint, "wb") as f:
                shutil.copyfileobj(resp, f)
        digest = sha256_of(Path(checkpoint).read_bytes())
        if digest != DEMUCS_CKPT_SHA256:  # not an assert: python -O must not skip an integrity check
            raise SystemExit(f"{checkpoint}: sha256 {digest} is not the pinned {DEMUCS_CKPT_SHA256}")
        official = load_model(torch.load(checkpoint, map_location="cpu", weights_only=False)).state_dict()
    assert all(torch.equal(official[k], v) for k, v in model.state_dict().items()), "hub weights differ from the .th checkpoint"
    return model, vi, {"signature": sig, "file": file, "url": url, "sha256": digest}


def make_vocals_core(model, vi):
    """Everything in HTDemucs.forward between the STFT and the iSTFT, for the vocals source only.

    Inputs are the tensors forward builds itself: `mag` = _magnitude(_spec(mix)) and the time-domain `mix`.
    Outputs: the de-normalised complex-as-channels spectrogram (before _mask/_ispec) and the time branch."""
    import torch

    class VocalsCore(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.m = model

        def forward(self, mag, mix):
            m = self.m
            x = mag
            B, C, Fq, T = x.shape
            mean = x.mean(dim=(1, 2, 3), keepdim=True)
            std = x.std(dim=(1, 2, 3), keepdim=True)
            x = (x - mean) / (1e-5 + std)
            xt = mix
            meant = xt.mean(dim=(1, 2), keepdim=True)
            stdt = xt.std(dim=(1, 2), keepdim=True)
            xt = (xt - meant) / (1e-5 + stdt)
            saved, saved_t, lengths, lengths_t = [], [], [], []
            for idx, encode in enumerate(m.encoder):
                lengths.append(x.shape[-1])
                inject = None
                if idx < len(m.tencoder):
                    lengths_t.append(xt.shape[-1])
                    tenc = m.tencoder[idx]
                    xt = tenc(xt)
                    if not tenc.empty:
                        saved_t.append(xt)
                    else:
                        inject = xt
                x = encode(x, inject)
                if idx == 0 and m.freq_emb is not None:
                    frs = torch.arange(x.shape[-2], device=x.device)
                    x = x + m.freq_emb_scale * m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                saved.append(x)
            b, c, f, t = x.shape  # bottom_channels > 0: the transformer runs on 512 channels, flattened over (f, t)
            x = m.channel_upsampler(x.reshape(b, c, f * t)).reshape(b, -1, f, t)
            xt = m.channel_upsampler_t(xt)
            x, xt = m.crosstransformer(x, xt)
            x = m.channel_downsampler(x.reshape(b, -1, f * t)).reshape(b, -1, f, t)
            xt = m.channel_downsampler_t(xt)
            for idx, decode in enumerate(m.decoder):
                x, pre = decode(x, saved.pop(-1), lengths.pop(-1))
                offset = m.depth - len(m.tdecoder)
                if idx >= offset:
                    tdec = m.tdecoder[idx - offset]
                    length_t = lengths_t.pop(-1)
                    if tdec.empty:
                        xt, _ = tdec(pre[:, :, 0], None, length_t)
                    else:
                        xt, _ = tdec(xt, saved_t.pop(-1), length_t)
            S = len(m.sources)
            spec_out = x.view(B, S, -1, Fq, T)[:, vi] * std + mean
            wave_out = xt.view(B, S, -1, mix.shape[-1])[:, vi] * stdt + meant
            return spec_out, wave_out

    return VocalsCore().eval()


def fold_static_graph(model, cap: int = FOLD_MAX_ELEMS):
    """Bake in everything that does not depend on the inputs: Shape of static tensors, Constant nodes and the
    position embeddings. ORT Web then sees no Shape/ConstantOfShape/ScatterND/Mod/Range/If/Loop nodes."""
    import onnx
    from onnx import numpy_helper as nh
    from onnx.reference import ReferenceEvaluator

    g = model.graph
    for node in [n for n in g.node if n.op_type == "Constant"]:
        g.initializer.append(nh.from_array(nh.to_array(node.attribute[0].t), node.output[0]))
    nodes = [n for n in g.node if n.op_type != "Constant"]
    consts = {t.name: nh.to_array(t) for t in g.initializer if math.prod(t.dims) <= cap}  # weights stay unread
    for _ in range(8):
        del g.node[:]
        g.node.extend(nodes)
        inferred = onnx.shape_inference.infer_shapes(model, data_prop=True).graph
        shapes = {v.name: v.type.tensor_type.shape for v in [*g.input, *inferred.value_info] if v.type.tensor_type.HasField("shape")}
        folded, rest = {}, []
        for node in nodes:
            if node.op_type == "Shape" and node.input[0] in shapes and all(d.HasField("dim_value") for d in shapes[node.input[0]].dim):
                dims = [d.dim_value for d in shapes[node.input[0]].dim]
                start = next((a.i for a in node.attribute if a.name == "start"), 0)
                end = next((a.i for a in node.attribute if a.name == "end"), len(dims))
                folded[node.output[0]] = np.array(dims[start:end], np.int64)
            elif node.input and all(i in consts for i in node.input if i):
                (value,) = ReferenceEvaluator(node).run(None, {i: consts[i] for i in node.input if i})
                if np.size(value) <= cap:
                    folded[node.output[0]] = np.asarray(value)
                else:
                    rest.append(node)
            else:
                rest.append(node)
            if node.output[0] in folded:
                consts[node.output[0]] = folded[node.output[0]]
        nodes = rest
        g.initializer.extend(nh.from_array(v, k) for k, v in folded.items())
        if not folded:
            break
    del g.node[:]
    live = {o.name for o in g.output}
    for node in reversed(nodes):  # dead-code elimination
        if any(o in live for o in node.output):
            live.update(i for i in node.input if i)
    g.node.extend(n for n in nodes if any(o in live for o in n.output))
    used = [t for t in g.initializer if t.name in live]
    del g.initializer[:], g.value_info[:]
    g.initializer.extend(used)
    return model


def store_weights_fp16(model):
    """Every float32 initializer with more than one element becomes float16 plus a Cast(to=FLOAT) so consumers
    still see float32. Single-element constants (eps, 0.5, ...) stay float32; activations are untouched."""
    import onnx
    from onnx import numpy_helper as nh

    g = model.graph
    casts, inits = [], []
    for t in g.initializer:
        a = nh.to_array(t)
        if t.data_type == onnx.TensorProto.FLOAT and a.size > 1:
            if np.abs(a).max() > 65504:
                raise ValueError(f"{t.name} does not fit in float16")
            inits.append(nh.from_array(a.astype(np.float16), t.name + "__fp16"))
            casts.append(onnx.helper.make_node("Cast", [t.name + "__fp16"], [t.name], to=onnx.TensorProto.FLOAT, name=t.name + "__cast"))
        else:
            inits.append(t)
    del g.initializer[:]
    g.initializer.extend(inits)
    nodes = list(g.node)
    del g.node[:]
    g.node.extend(casts + nodes)
    return model


def op_counts(model) -> dict[str, int]:
    counts: dict[str, int] = {}
    for n in model.graph.node:
        counts[n.op_type] = counts.get(n.op_type, 0) + 1
    return dict(sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])))


def demucs_segment_vocals(model, run_core, chunk):
    """One training-length segment [2, 343980] -> vocals [2, 343980]: STFT, the ONNX core, mask, iSTFT, time branch."""
    import torch

    z = model._spec(torch.from_numpy(chunk)[None])
    spec_out, wave_out = run_core(model._magnitude(z).numpy(), chunk[None])
    zout = model._mask(z, torch.from_numpy(spec_out)[:, None])
    return (model._ispec(zout, chunk.shape[-1])[:, 0] + torch.from_numpy(wave_out))[0].numpy()


def demucs_apply_vocals(model, run_core, mix, overlap=0.25):
    """Reference for demucs.apply.apply_model(model, mix, shifts=0, split=True, overlap=0.25), vocals only.

    `mix` is float32 [2, n]; `run_core(mag, mix) -> (spec_out, wave_out)` is the ONNX core. Returns [2, n].
    Segments start every `stride` samples; each is padded to the training length the way TensorChunk.padded does
    (centred: real audio on the left where it exists, zeros beyond the clip), run, trimmed back, and blended
    with a triangular weight that is normalised by the summed weights."""
    seg = int(model.segment * model.samplerate)
    n = mix.shape[-1]
    stride = int((1 - overlap) * seg)
    ramp = np.concatenate([np.arange(1, seg // 2 + 1), np.arange(seg - seg // 2, 0, -1)]).astype(np.float32)
    weight = ramp / ramp.max()
    out = np.zeros((2, n), np.float32)
    total = np.zeros(n, np.float32)
    for offset in range(0, n, stride):
        length = min(seg, n - offset)
        delta = seg - length
        start = offset - delta // 2
        lo, hi = max(0, start), min(n, start + seg)
        chunk = np.pad(mix[:, lo:hi], ((0, 0), (lo - start, start + seg - hi))).astype(np.float32)
        voc = demucs_segment_vocals(model, run_core, chunk)[:, delta // 2: delta // 2 + length]
        out[:, offset:offset + length] += weight[:length] * voc
        total[offset:offset + length] += weight[:length]
    return out / total


def parity_input_demucs(seconds: int = FIXTURE_SECONDS) -> tuple[np.ndarray, dict]:
    """Deterministic mono signal at 44.1 kHz: a vibrato harmonic "voice", three steady harmonic "instruments" and
    LCG noise. Closed form, so TypeScript rebuilds it sample for sample (float64 maths, then Float32).

      t = n / 44100
      voice(t) = 0.12 * env(t) * sum_{k=1..8} 0.75^(k-1) * sin(k * ph(t) + 0.3 (k-1))
      env(t)   = 0.55 + 0.45 sin(2 pi 0.35 t)
      ph(t)    = 2 pi f0 t - (f0 d / fv) cos(2 pi fv t) + f0 d / fv            (f(t) = f0 (1 + d sin(2 pi fv t)))
      inst(t)  = sum_{(f, a)} a * sum_{k=1..4} 0.6^(k-1) sin(2 pi f k t + 0.7 k)
      noise_n  = 0.01 * (2 u_n - 1), n = 0, 1, 2, ...
      u_n      : the LCG state s starts at 12345; for each sample, first s = (1664525 * s + 1013904223) mod 2^32
                 (update, then use), then u_n = s / 2^32. So sample 0 uses the state after one update, never 12345.
      x(t)     = voice + inst + noise, summed left to right in that order; each sum runs in the order written
                 (instruments in `params` order, then k), each product left to right.
    """
    params = {"f0": 196.0, "vibratoHz": 5.5, "vibratoDepth": 0.015, "voiceGain": 0.12, "envHz": 0.35,
              "harmonics": 8, "harmonicDecay": 0.75, "instruments": [[110.0, 0.10], [164.81, 0.08], [261.63, 0.06]],
              "instrumentHarmonics": 4, "instrumentDecay": 0.6, "noiseGain": 0.01,
              "lcg": {"seed": 12345, "mul": 1664525, "add": 1013904223, "mod": 2 ** 32}}
    n = seconds * DEMUCS_SR
    t = np.arange(n, dtype=np.float64) / DEMUCS_SR
    f0, fv, d = params["f0"], params["vibratoHz"], params["vibratoDepth"]
    ph = 2 * math.pi * f0 * t - (f0 * d / fv) * np.cos(2 * math.pi * fv * t) + f0 * d / fv
    env = 0.55 + 0.45 * np.sin(2 * math.pi * params["envHz"] * t)
    voice = params["voiceGain"] * env * sum(0.75 ** (k - 1) * np.sin(k * ph + 0.3 * (k - 1)) for k in range(1, 9))
    inst = sum(a * 0.6 ** (k - 1) * np.sin(2 * math.pi * f * k * t + 0.7 * k) for f, a in params["instruments"] for k in range(1, 5))
    state, noise = params["lcg"]["seed"], np.empty(n)
    for i in range(n):
        state = (1664525 * state + 1013904223) % 2 ** 32
        noise[i] = state / 2 ** 32
    x = voice + inst + params["noiseGain"] * (2 * noise - 1)
    return x.astype(np.float32), params


def parity_input_demucs_stereo(seconds: int = STEREO_FIXTURE_SECONDS) -> tuple[np.ndarray, dict]:
    """Deterministic stereo signal at 44.1 kHz, [2, n] (left, right), built to be asymmetric: the voice is half as loud
    on the right and the three instruments are panned differently, so swapping the channels changes the input a lot.
    Closed form, so TypeScript rebuilds it sample for sample (float64 maths, then Float32).

      t = n / 44100, c = 0 (left) or 1 (right)
      voice_c(t) = g_c * env(t) * sum_{k=1..8} 0.75^(k-1) * sin(k * ph(t) + 0.3 (k-1))      g = (0.12, 0.06)
      env(t)     = 0.55 + 0.45 sin(2 pi 0.35 t)
      ph(t)      = 2 pi f0 t - (f0 d / fv) cos(2 pi fv t) + f0 d / fv            (f0 196, d 0.015, fv 5.5)
      inst_c(t)  = sum_{(f, a, pan_0, pan_1)} a * pan_c * sum_{k=1..4} 0.6^(k-1) sin(2 pi f k t + 0.7 k)
      noise_c,n  = 0.01 * (2 u - 1). The LCG state s starts at 12345. For each sample n: first s = (1664525 * s +
                   1013904223) mod 2^32, then u = s / 2^32 for the left channel; then s is updated again (update,
                   then use) and u = s / 2^32 for the right channel. So sample 0 uses the state after one update (left) and after two updates (right), never 12345.
      x_c(t)     = voice_c + inst_c + noise_c, summed left to right in that order; each sum runs in the order written
                   (instruments in `params` order, then k), each product left to right.
    """
    params = {"f0": 196.0, "vibratoHz": 5.5, "vibratoDepth": 0.015, "voiceGain": [0.12, 0.06], "envHz": 0.35,
              "harmonics": 8, "harmonicDecay": 0.75,
              "instruments": [[110.0, 0.10, 1.0, 0.3], [164.81, 0.08, 0.4, 1.0], [261.63, 0.06, 0.8, 0.5]],
              "instrumentHarmonics": 4, "instrumentDecay": 0.6, "noiseGain": 0.01,
              "lcg": {"seed": 12345, "mul": 1664525, "add": 1013904223, "mod": 2 ** 32}}
    n = seconds * DEMUCS_SR
    t = np.arange(n, dtype=np.float64) / DEMUCS_SR
    f0, fv, d = params["f0"], params["vibratoHz"], params["vibratoDepth"]
    ph = 2 * math.pi * f0 * t - (f0 * d / fv) * np.cos(2 * math.pi * fv * t) + f0 * d / fv
    env = 0.55 + 0.45 * np.sin(2 * math.pi * params["envHz"] * t)
    harmonic = sum(0.75 ** (k - 1) * np.sin(k * ph + 0.3 * (k - 1)) for k in range(1, 9))
    state, noise = params["lcg"]["seed"], np.empty((2, n))
    for i in range(n):
        for c in range(2):
            state = (1664525 * state + 1013904223) % 2 ** 32
            noise[c, i] = state / 2 ** 32
    out = np.empty((2, n))
    for c in range(2):
        voice = params["voiceGain"][c] * env * harmonic
        inst = sum(a * pan[c] * 0.6 ** (k - 1) * np.sin(2 * math.pi * f * k * t + 0.7 * k)
                   for f, a, *pan in params["instruments"] for k in range(1, 5))
        out[c] = voice + inst + params["noiseGain"] * (2 * noise[c] - 1)
    return out.astype(np.float32), params


def export_demucs_stereo_fixture(checkpoint: str | None) -> None:
    """Writes tests/fixtures/demucs-vocals-parity-stereo.json only: the shipped model files are not touched."""
    import copy

    import torch
    from demucs.apply import apply_model

    torch.set_grad_enabled(False)
    model, vi, _ = load_vocals_model(checkpoint)
    rounded = copy.deepcopy(model)
    for p in rounded.parameters():
        p.data = p.data.half().float()
    clip, params = parity_input_demucs_stereo()
    want = apply_model(rounded, torch.from_numpy(clip)[None], shifts=0, split=True, overlap=0.25)[0, vi].numpy().mean(0)
    z = rounded._spec(torch.from_numpy(clip[:, :DEMUCS_SEGMENT])[None])
    spec = rounded._magnitude(z)[0].numpy()  # [4, 2048, 336]: left re, left im, right re, right im
    rng = np.random.default_rng(23)
    picks = [(int(c), int(f), int(t)) for c, f, t in zip(rng.integers(0, 4, 100), rng.integers(0, 2048, 100), rng.integers(0, 336, 100))]
    picks += [(2, 0, 0), (3, 2047, 335), (2, 981, 167), (3, 306, 166)]

    def sig(v):
        return float(f"{v:.6g}")

    stride = int((1 - 0.25) * DEMUCS_SEGMENT)
    fixture = {
        "model": DEMUCS_DIR,
        "input": {"kind": "synthetic", "sampleRate": DEMUCS_SR, "seconds": STEREO_FIXTURE_SECONDS, "samples": clip.shape[1],
                  "channels": "stereo: left, right", "formula": parity_input_demucs_stereo.__doc__.strip(), "params": params},
        "reference": {"apply": "demucs.apply.apply_model(model, mix, shifts=0, split=True, overlap=0.25), vocals source, stereo input",
                      "weights": "htdemucs_ft sub-model rounded to float16 and back", "segmentSamples": DEMUCS_SEGMENT, "stride": stride,
                      "segments": len(range(0, clip.shape[1], stride)), "monoMix": "mean of the two vocal channels",
                      "sampleStride": FIXTURE_STRIDE, "rms": sig(np.sqrt(np.mean(want ** 2))),
                      "vocalsMono": [sig(v) for v in want[::FIXTURE_STRIDE]]},
        "spec": {"segment": 0, "layout": "[channel (re/im of left, then right), bin, frame]; _magnitude(_spec(mix[:, :segmentSamples]))",
                 "shape": list(spec.shape), "picks": [[c, f, t, sig(spec[c, f, t])] for c, f, t in picks]},
    }
    path = ROOT / "tests" / "fixtures" / "demucs-vocals-parity-stereo.json"
    path.write_text(json.dumps(fixture, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB, vocals rms {fixture['reference']['rms']}")


def read_wav_excerpt(path: str, start_s: float, seconds: float) -> np.ndarray:
    """Mono 44.1 kHz wav -> float32 [2, n] (the mono channel duplicated), as the Song Lab worker feeds Demucs."""
    import soundfile as sf

    audio, sr = sf.read(path, start=int(start_s * DEMUCS_SR), frames=int(seconds * DEMUCS_SR), dtype="float32", always_2d=True)
    assert sr == DEMUCS_SR, f"{path} is {sr} Hz; Demucs needs {DEMUCS_SR} Hz"
    return np.ascontiguousarray(np.stack([audio.mean(1)] * 2))


def require_snr(proof: str, value: float) -> None:
    print(f"{proof}: {value:.1f} dB")
    if not value >= MIN_SNR_DB:  # also catches NaN
        raise SystemExit(f"{proof} is {value:.1f} dB, below the {MIN_SNR_DB:.0f} dB bar: nothing was written to public/ or tests/")


def pin_output_shapes(model, shapes: dict[str, tuple[int, ...]]):
    """Give each named graph output a fixed shape, so the graph agrees with the manifest."""
    for o in model.graph.output:
        if o.name in shapes:
            del o.type.tensor_type.shape.dim[:]
            for d in shapes[o.name]:
                o.type.tensor_type.shape.dim.add().dim_value = d
    return model


def ship(build, model_dir: str, fixture_name: str, *args) -> None:
    """Build and prove everything in a temporary directory; only a fully proven export replaces the shipped files."""
    import tempfile

    with tempfile.TemporaryDirectory(prefix=f"{model_dir}-stage-") as tmp:
        stage = Path(tmp)
        build(stage, *args)
        out = ROOT / "public" / "models" / model_dir
        out.mkdir(parents=True, exist_ok=True)
        for old in [*out.glob("model.onnx"), *out.glob("model.onnx.part*")]:
            old.unlink()
        for f in (stage / model_dir).iterdir():
            shutil.move(str(f), out / f.name)
        fixture = ROOT / "tests" / "fixtures" / fixture_name
        fixture.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(stage / fixture_name), fixture)
        print(f"shipped {out.relative_to(ROOT)}/ and {fixture.relative_to(ROOT)}")


def write_onnx(out: Path, data: bytes) -> list[dict]:
    """One model.onnx when it fits, else model.onnx.part0/1/... of at most ONNX_PART_BYTES. Returns the manifest `parts`."""
    if len(data) <= ONNX_PART_BYTES:
        (out / "model.onnx").write_bytes(data)
        return [{"name": "model.onnx", "bytes": len(data), "sha256": sha256_of(data)}]
    parts = []
    for i, start in enumerate(range(0, len(data), ONNX_PART_BYTES)):
        blob = data[start:start + ONNX_PART_BYTES]
        (out / f"model.onnx.part{i}").write_bytes(blob)
        parts.append({"name": f"model.onnx.part{i}", "bytes": len(blob), "sha256": sha256_of(blob)})
    return parts


def build_demucs(stage: Path, checkpoint: str | None, audio: str | None) -> None:
    import copy
    import importlib.metadata
    import io
    import os
    import time

    import onnx
    import onnxruntime as ort
    import torch
    from demucs.apply import apply_model

    torch.set_grad_enabled(False)
    model, vi, ckpt = load_vocals_model(checkpoint)
    core = make_vocals_core(model, vi)
    assert (model.nfft, model.hop_length, int(model.segment * model.samplerate), model.samplerate) == \
        (DEMUCS_NFFT, DEMUCS_HOP, DEMUCS_SEGMENT, DEMUCS_SR)

    # Wrapper == forward: _ispec(_mask(z, spec_out)) + wave_out equals the vocals of model.forward (fp32, random segment).
    gen = torch.Generator().manual_seed(0)
    mix = torch.randn(1, 2, DEMUCS_SEGMENT, generator=gen) * 0.1
    z = model._spec(mix)
    mag = model._magnitude(z)
    spec_out, wave_out = core(mag, mix)
    rebuilt = model._ispec(model._mask(z, spec_out[:, None]), DEMUCS_SEGMENT)[:, 0] + wave_out
    err = float((rebuilt - model(mix)[:, vi]).abs().max())
    print(f"wrapper vs HTDemucs.forward (fp32, random segment): max abs error {err:.2e}")
    assert err < 1e-5

    torch.backends.mha.set_fastpath_enabled(False)  # the fused MHA kernel has no ONNX symbolic
    buf = io.BytesIO()
    torch.onnx.export(core, (mag, mix), buf, dynamo=False, opset_version=17, do_constant_folding=True,
                      input_names=["mag", "mix"], output_names=["spec_out", "wave_out"])
    torch.backends.mha.set_fastpath_enabled(True)
    graph = onnx.load_from_string(buf.getvalue())
    raw_ops = op_counts(graph)
    graph = pin_output_shapes(store_weights_fp16(fold_static_graph(graph)),
                              {"spec_out": tuple(spec_out.shape), "wave_out": tuple(wave_out.shape)})
    onnx.checker.check_model(graph)
    data = graph.SerializeToString()
    ops = op_counts(graph)
    print(f"graph: {len(raw_ops)} op types raw -> {len(ops)} after folding; {len(data) / 1e6:.1f} MB; ops {ops}")

    out = stage / DEMUCS_DIR
    out.mkdir()
    parts = write_onnx(out, data)
    dist = importlib.metadata.distribution("demucs")
    (out / "LICENSE").write_text(dist.read_text("licenses/LICENSE"))
    (out / "NOTICE.txt").write_text(
        "Demucs is copyright (c) Meta Platforms, Inc. and affiliates and licensed under MIT.\n"
        f"Source: https://github.com/facebookresearch/demucs (htdemucs_ft bag, vocals specialist {ckpt['signature']}: {ckpt['url']}).\n"
        "Converted to ONNX (weights float16, compute float32) by tools/export_song_models.py for in-browser separation.\n")
    manifest = {
        "format": "onnx", "formatVersion": 1, "name": "Demucs v4 htdemucs_ft vocals specialist (ONNX core: no STFT/iSTFT)",
        "source": "https://github.com/facebookresearch/demucs", "bag": DEMUCS_BAG, "checkpoint": ckpt, "license": "MIT",
        "opset": 17, "weightsDtype": "float16", "computeDtype": "float32",
        "sampleRate": DEMUCS_SR, "segmentSamples": DEMUCS_SEGMENT, "nfft": DEMUCS_NFFT, "hop": DEMUCS_HOP, "sources": ["vocals"],
        "inputs": [{"name": "mag", "shape": list(mag.shape), "note": "_magnitude(_spec(mix)): complex-as-channels, [1, 2 channels x (re, im), 2048 bins, 336 frames]"},
                   {"name": "mix", "shape": list(mix.shape), "note": "time-domain segment"}],
        "outputs": [{"name": "spec_out", "shape": list(spec_out.shape), "note": "de-normalised frequency branch, before _mask and _ispec"},
                    {"name": "wave_out", "shape": list(wave_out.shape), "note": "de-normalised time branch; vocals = _ispec(_mask(z, spec_out)) + wave_out"}],
        "parts": parts, "bytes": len(data), "sha256": sha256_of(data), "ops": ops,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    print(f"{DEMUCS_DIR}: {len(data) / 1e6:.1f} MB in parts {[p['bytes'] for p in parts]}")

    # Everything below runs on the files as shipped: reassemble the parts and check them against the manifest.
    shipped = b"".join((out / p["name"]).read_bytes() for p in parts)
    assert sha256_of(shipped) == manifest["sha256"]
    session = ort.InferenceSession(shipped, providers=["CPUExecutionProvider"])
    def run_core(m, x):
        return session.run(None, {"mag": m, "mix": x})

    def fp32_core(m, x):
        a, b = core(torch.from_numpy(m), torch.from_numpy(x))
        return a.numpy(), b.numpy()

    if audio:
        seg = read_wav_excerpt(audio, 60, DEMUCS_SEGMENT / DEMUCS_SR)
        z = model._spec(torch.from_numpy(seg)[None])
        mag = model._magnitude(z).numpy()
        ref_spec, ref_wave = fp32_core(mag, seg[None])
        run_core(mag, seg[None])  # warm-up
        times = []
        for _ in range(3):
            t0 = time.perf_counter()
            got_spec, got_wave = run_core(mag, seg[None])
            times.append(time.perf_counter() - t0)

        def final(s, w):
            return (model._ispec(model._mask(z, torch.from_numpy(s)[:, None]), DEMUCS_SEGMENT)[:, 0] + torch.from_numpy(w)).numpy()

        print("P1 SNR ORT(fp16-stored) vs PyTorch fp32 on one 7.8 s real segment")
        require_snr("P1 spec_out", snr_db(ref_spec, got_spec))
        require_snr("P1 wave_out", snr_db(ref_wave, got_wave))
        require_snr("P1 vocals", snr_db(final(ref_spec, ref_wave), final(got_spec, got_wave)))
        print(f"P4 ORT CPU ({os.cpu_count()} cores) per 7.8 s segment: "
              f"{min(times):.2f} s best, {sorted(times)[1]:.2f} s median of 3")
        clip = read_wav_excerpt(audio, 60, 20)
        want = apply_model(model, torch.from_numpy(clip)[None], shifts=0, split=True, overlap=0.25)[0, vi].numpy()
        got = demucs_apply_vocals(model, run_core, clip)
        print("P2 SNR demucs_apply_vocals(ORT) vs apply_model(PyTorch, shifts=0) on 20 s real excerpt")
        require_snr("P2", snr_db(want, got))

    # P3 fixture: synthetic input, reference = PyTorch apply_model on weights rounded to fp16 and back.
    rounded = copy.deepcopy(model)
    for p in rounded.parameters():
        p.data = p.data.half().float()
    mono, params = parity_input_demucs()
    clip = np.stack([mono, mono])
    want = apply_model(rounded, torch.from_numpy(clip)[None], shifts=0, split=True, overlap=0.25)[0, vi].numpy().mean(0)
    got = demucs_apply_vocals(model, run_core, clip).mean(0)
    print(f"P3 synthetic fixture: ORT pipeline vs fp16-rounded PyTorch apply_model, vocals rms {float(np.sqrt(np.mean(want ** 2))):.4f}")
    require_snr("P3", snr_db(want, got))
    z = rounded._spec(torch.from_numpy(clip[:, :DEMUCS_SEGMENT])[None])
    spec = rounded._magnitude(z)[0].numpy()  # [4, 2048, 336]
    rng = np.random.default_rng(11)
    picks = [(int(c), int(f), int(t)) for c, f, t in zip(rng.integers(0, 4, 196), rng.integers(0, 2048, 196), rng.integers(0, 336, 196))]
    picks += [(0, 0, 0), (1, 2047, 0), (2, 0, 335), (3, 2047, 335)]

    def sig(v):
        return float(f"{v:.6g}")

    fixture = {
        "model": DEMUCS_DIR,
        "input": {"kind": "synthetic", "sampleRate": DEMUCS_SR, "seconds": FIXTURE_SECONDS, "samples": len(mono),
                  "channels": "mono duplicated to stereo", "formula": parity_input_demucs.__doc__.strip(), "params": params},
        "reference": {"apply": "demucs.apply.apply_model(model, mix, shifts=0, split=True, overlap=0.25), vocals source",
                      "weights": "htdemucs_ft sub-model rounded to float16 and back", "segmentSamples": DEMUCS_SEGMENT,
                      "stride": int((1 - 0.25) * DEMUCS_SEGMENT), "segments": len(range(0, len(mono), int((1 - 0.25) * DEMUCS_SEGMENT))),
                      "monoMix": "mean of the two channels", "sampleStride": FIXTURE_STRIDE, "rms": sig(np.sqrt(np.mean(want ** 2))),
                      "vocalsMono": [sig(v) for v in want[::FIXTURE_STRIDE]]},
        "spec": {"segment": 0, "layout": "[channel (re/im of left, right), bin, frame]; _magnitude(_spec(mix[:, :segmentSamples]))",
                 "shape": list(spec.shape), "picks": [[c, f, t, sig(spec[c, f, t])] for c, f, t in picks]},
    }
    path = stage / "demucs-vocals-parity.json"
    path.write_text(json.dumps(fixture, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB (staged)")


# ---------------------------------------------------------------------------------------------
# CREPE full -> ONNX
# ---------------------------------------------------------------------------------------------
CREPE_FULL_DIR = "crepe-full-1"
CREPE_FULL_SHA256 = "133225604dedd2e4005f8bbd1bd0a2ec073ba8b7a6cd31ff6d5edbbfa3539986"  # torchcrepe 0.0.24 assets/full.pth
CREPE_RATE, CREPE_FRAME, CREPE_HOP, CREPE_BINS = 16000, 1024, 160, 360
CREPE_SAMPLES = 81920  # 5.12 s of synthetic audio: 512 centred frames
CREPE_PROOF_FRAMES = 512
CREPE_FIXTURE_STRIDE = 8  # the fixture holds proof frames 0, 8, ..., 504
CREPE_REAL_CHUNKS, CREPE_REAL_CHUNK_FRAMES = 16, 32  # real proof frames: 16 evenly spaced runs of 32
CREPE_CONFIDENT = 0.5  # P2 only counts frames whose reference activation peaks at or above this
CREPE_AGREE_MIN = 0.995
CREPE_BATCH = 256  # the app's BATCH in vocalPitch.ts


def parity_audio_crepe() -> tuple[np.ndarray, dict]:
    """Deterministic 16 kHz mono signal: a harmonic voice gliding 110 -> 880 Hz under a tremolo, plus LCG noise.
    Closed form, so TypeScript rebuilds it sample for sample (float64 maths, then Float32). No pow, exp or log.
    Every sum and product is evaluated left to right exactly as written.

      n = 0 .. 81919, t = n / 16000
      ph(t)    = (2 * pi) * ((110 * t) + ((75.1953125 * t) * t))        (linear glide: 110 Hz at t = 0, 880 Hz at t = 5.12 s)
      env(t)   = 0.6 + 0.4 * sin(2 * pi * 1.7 * t)
      a_1 = 1, a_k = a_(k-1) * 0.7 for k = 2..6
      voice(t) = a_1 sin(1 ph + 0.3 * 0) + a_2 sin(2 ph + 0.3 * 1) + ... + a_6 sin(6 ph + 0.3 * 5)    (summed in that order)
      u_n      : the LCG state s starts at 12345; for each sample, first s = (1664525 * s + 1013904223) mod 2^32
                 (update, then use), then u_n = s / 2^32. So sample 0 uses the state after one update, never 12345.
      audio[n] = Float32( (env(t) * voice(t)) + (0.02 * ((2 * u_n) - 1)) )
    """
    params = {"glideHz": [110.0, 880.0], "glideHalfSlope": 75.1953125, "tremoloHz": 1.7, "harmonics": 6, "harmonicDecay": 0.7,
              "noiseGain": 0.02, "lcg": {"seed": 12345, "mul": 1664525, "add": 1013904223, "mod": 2 ** 32}}
    t = np.arange(CREPE_SAMPLES, dtype=np.float64) / CREPE_RATE
    ph = (2 * math.pi) * ((110 * t) + ((75.1953125 * t) * t))
    env = 0.6 + 0.4 * np.sin(2 * math.pi * 1.7 * t)
    amp, voice = 1.0, 0.0
    for k in range(1, 7):
        if k > 1:
            amp = amp * 0.7
        voice = voice + amp * np.sin(k * ph + 0.3 * (k - 1))
    state, u = 12345, np.empty(CREPE_SAMPLES)
    for n in range(CREPE_SAMPLES):
        state = (1664525 * state + 1013904223) % 2 ** 32
        u[n] = state / 2 ** 32
    return ((env * voice) + (0.02 * ((2 * u) - 1))).astype(np.float32), params


def normalized_frames(audio: np.ndarray, indices) -> np.ndarray:
    """The model input, exactly as src/learn/vocalPitch.ts normalizedFrame builds it: frame `index` is
    audio[index * 160 - 512 + m] for m = 0 .. 1023 (0 outside the audio), as Float32, then
      mean = (left-to-right float64 sum of the 1024 values) / 1024
      each value = Float32(value - mean)
      sd   = max(1e-10, sqrt((left-to-right float64 sum of the squares of those stored values) / 1023))
      each value = Float32(value / sd)
    """
    out = np.empty((len(indices), CREPE_FRAME), np.float32)
    for row, index in enumerate(indices):
        start = index * CREPE_HOP - CREPE_FRAME // 2
        d = np.zeros(CREPE_FRAME, np.float32)
        lo, hi = max(start, 0), min(start + CREPE_FRAME, len(audio))
        if hi > lo:
            d[lo - start:hi - start] = audio[lo:hi]
        d = (d.astype(np.float64) - np.cumsum(d, dtype=np.float64)[-1] / CREPE_FRAME).astype(np.float32)
        sd = max(1e-10, math.sqrt(np.cumsum(d.astype(np.float64) ** 2)[-1] / (CREPE_FRAME - 1)))
        out[row] = (d.astype(np.float64) / sd).astype(np.float32)
    return out


def read_crepe_audio(path: str) -> np.ndarray:
    """Any mono-able wav -> float32 at 16 kHz, as the app's pitch path receives it."""
    import soundfile as sf
    from scipy.signal import resample_poly

    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    g = math.gcd(CREPE_RATE, sr)
    return resample_poly(audio.mean(1), CREPE_RATE // g, sr // g).astype(np.float32)


def crepe_tensors(state) -> dict[str, np.ndarray]:
    """The graph's float32 tensors. Batch norm (after the ReLU, so it cannot fold into the conv) becomes y * scale + shift."""
    t = {}
    for i in range(1, 7):
        bn = {k: state[f"conv{i}_BN.{k}"].double().numpy() for k in ("weight", "bias", "running_mean", "running_var")}
        scale = bn["weight"] / np.sqrt(bn["running_var"] + CREPE_BN_EPS)
        t[f"conv{i}.weight"] = state[f"conv{i}.weight"].numpy().astype(np.float32)
        t[f"conv{i}.bias"] = state[f"conv{i}.bias"].numpy().astype(np.float32)
        t[f"conv{i}.scale"] = scale.astype(np.float32).reshape(1, -1, 1, 1)
        t[f"conv{i}.shift"] = (bn["bias"] - bn["running_mean"] * scale).astype(np.float32).reshape(1, -1, 1, 1)
    t["classifier.weight"] = np.ascontiguousarray(state["classifier.weight"].numpy().astype(np.float32).T)  # [2048, 360]
    t["classifier.bias"] = state["classifier.bias"].numpy().astype(np.float32)
    return t


def crepe_graph(tensors: dict[str, np.ndarray]):
    """torchcrepe.Crepe('full').forward as ONNX: [N, 1024] normalised frames -> [N, 360] sigmoid activations.
    Ops: Reshape, Pad, Conv, Relu, Mul, Add, MaxPool, Transpose, MatMul, Sigmoid (all in ORT Web's WebGPU EP)."""
    from onnx import TensorProto, helper as h, numpy_helper as nh

    inits = [nh.from_array(np.array([-1, 1, CREPE_FRAME, 1], np.int64), "shape.in"),
             nh.from_array(np.array([-1, 2048], np.int64), "shape.out")]
    nodes = [h.make_node("Reshape", ["frames", "shape.in"], ["x0"], name="to_nchw")]
    x = "x0"
    for i in range(1, 7):
        top, bottom = (254, 254) if i == 1 else (31, 32)  # torchcrepe's F.pad before each conv, along the time axis
        w = tensors[f"conv{i}.weight"]
        inits.append(nh.from_array(np.array([0, 0, top, 0, 0, 0, bottom, 0], np.int64), f"conv{i}.pads"))
        inits += [nh.from_array(tensors[f"conv{i}.{k}"], f"conv{i}.{k}") for k in ("weight", "bias", "scale", "shift")]
        nodes += [
            h.make_node("Pad", [x, f"conv{i}.pads"], [f"conv{i}.padded"], name=f"conv{i}_pad", mode="constant"),
            h.make_node("Conv", [f"conv{i}.padded", f"conv{i}.weight", f"conv{i}.bias"], [f"conv{i}.out"], name=f"conv{i}",
                        kernel_shape=[w.shape[2], 1], strides=[4 if i == 1 else 1, 1]),
            h.make_node("Relu", [f"conv{i}.out"], [f"conv{i}.relu"], name=f"conv{i}_relu"),
            h.make_node("Mul", [f"conv{i}.relu", f"conv{i}.scale"], [f"conv{i}.scaled"], name=f"conv{i}_bn_scale"),
            h.make_node("Add", [f"conv{i}.scaled", f"conv{i}.shift"], [f"conv{i}.bn"], name=f"conv{i}_bn_shift"),
            h.make_node("MaxPool", [f"conv{i}.bn"], [f"conv{i}.pool"], name=f"conv{i}_pool", kernel_shape=[2, 1], strides=[2, 1]),
        ]
        x = f"conv{i}.pool"
    inits += [nh.from_array(tensors["classifier.weight"], "classifier.weight"), nh.from_array(tensors["classifier.bias"], "classifier.bias")]
    nodes += [
        h.make_node("Transpose", [x], ["swapped"], name="time_major", perm=[0, 2, 1, 3]),  # torchcrepe: permute(0, 2, 1, 3)
        h.make_node("Reshape", ["swapped", "shape.out"], ["flat"], name="flatten"),
        h.make_node("MatMul", ["flat", "classifier.weight"], ["logits_nobias"], name="classifier"),
        h.make_node("Add", ["logits_nobias", "classifier.bias"], ["logits"], name="classifier_bias"),
        h.make_node("Sigmoid", ["logits"], ["activations"], name="sigmoid"),
    ]
    graph = h.make_graph(nodes, "crepe_full", [h.make_tensor_value_info("frames", TensorProto.FLOAT, ["N", CREPE_FRAME])],
                         [h.make_tensor_value_info("activations", TensorProto.FLOAT, ["N", CREPE_BINS])], inits)
    return h.make_model(graph, opset_imports=[h.make_opsetid("", 17)], ir_version=8, producer_name="piano61-export_song_models")


def crepe_torch(state, rounded: dict[str, np.ndarray] | None = None):
    """torchcrepe.Crepe('full') in eval mode. With `rounded` (the graph's tensors as float16-and-back) it carries exactly the
    weights the shipped graph computes with: batch norm becomes scale/shift, with mean 0, var 1 and eps 0."""
    import torch
    import torchcrepe

    model = torchcrepe.Crepe("full")
    state = dict(state)
    if rounded is not None:
        def half(a):
            return torch.from_numpy(a.astype(np.float16).astype(np.float32))

        for i in range(1, 7):
            state[f"conv{i}.weight"], state[f"conv{i}.bias"] = half(rounded[f"conv{i}.weight"]), half(rounded[f"conv{i}.bias"])
            state[f"conv{i}_BN.weight"], state[f"conv{i}_BN.bias"] = half(rounded[f"conv{i}.scale"]).flatten(), half(rounded[f"conv{i}.shift"]).flatten()
            state[f"conv{i}_BN.running_mean"] = torch.zeros_like(state[f"conv{i}_BN.running_mean"])
            state[f"conv{i}_BN.running_var"] = torch.ones_like(state[f"conv{i}_BN.running_var"])
        state["classifier.weight"], state["classifier.bias"] = half(rounded["classifier.weight"]).T.contiguous(), half(rounded["classifier.bias"])
    model.load_state_dict(state)
    if rounded is not None:
        for i in range(1, 7):
            getattr(model, f"conv{i}_BN").eps = 0.0
    return model.eval()


def run_torch(model, frames: np.ndarray, dtype=None, batch: int = 32) -> np.ndarray:
    import torch

    dtype = dtype or torch.float32
    with torch.no_grad():
        return np.concatenate([model(torch.from_numpy(frames[i:i + batch]).to(dtype)).double().numpy() for i in range(0, len(frames), batch)])


def run_ort(session, frames: np.ndarray) -> np.ndarray:
    return np.concatenate([session.run(None, {"frames": frames[i:i + CREPE_BATCH]})[0] for i in range(0, len(frames), CREPE_BATCH)]).astype(np.float64)


def require_agreement(proof: str, want: np.ndarray, got: np.ndarray) -> None:
    """P2: the argmax bin of `got` equals that of `want` on the frames where `want` peaks at CREPE_CONFIDENT or higher."""
    sure = want.max(1) >= CREPE_CONFIDENT
    rate = float(np.mean(want[sure].argmax(1) == got[sure].argmax(1))) if sure.any() else float("nan")
    print(f"{proof}: argmax agrees on {rate * 100:.2f}% of {int(sure.sum())} of {len(want)} frames with peak >= {CREPE_CONFIDENT}")
    if not rate >= CREPE_AGREE_MIN:  # also catches an empty set
        raise SystemExit(f"{proof} is {rate * 100:.2f}%, below the {CREPE_AGREE_MIN * 100:.1f}% bar: nothing was written to public/ or tests/")


def build_crepe_full(stage: Path, weights: str, audio: str | None) -> None:
    import importlib.metadata
    import os
    import time

    import onnx
    import onnxruntime as ort
    import torch

    torch.set_grad_enabled(False)
    digest = sha256_of(Path(weights).read_bytes())
    if digest != CREPE_FULL_SHA256:  # not an assert: python -O must not skip an integrity check
        raise SystemExit(f"{weights}: sha256 {digest} is not the pinned {CREPE_FULL_SHA256}")
    state = torch.load(weights, map_location="cpu")
    fp32 = crepe_torch(state)
    tensors = crepe_tensors(state)
    if fp32.conv1_BN.eps != CREPE_BN_EPS:
        raise SystemExit(f"torchcrepe batch-norm eps is {fp32.conv1_BN.eps}, not {CREPE_BN_EPS}")

    graph = store_weights_fp16(crepe_graph(tensors))
    onnx.checker.check_model(graph)
    data = graph.SerializeToString()
    ops = op_counts(graph)
    out = stage / CREPE_FULL_DIR
    out.mkdir()
    parts = write_onnx(out, data)
    dist = importlib.metadata.distribution("torchcrepe")
    (out / "LICENSE").write_text((ROOT / "public" / "models" / "crepe-tiny-1" / "LICENSE").read_text())  # marl/crepe + torchcrepe, both MIT
    (out / "NOTICE.txt").write_text(
        "CREPE is copyright (c) 2018 Jong Wook Kim; the torchcrepe weights are copyright (c) 2020 Max Morrison. Both MIT.\n"
        "Sources: https://github.com/marl/crepe and https://github.com/maxrmorrison/torchcrepe (full capacity).\n"
        "Converted to ONNX (weights float16, compute float32) by tools/export_song_models.py for in-browser pitch tracking.\n")
    manifest = {
        "format": "onnx", "formatVersion": 1, "name": "CREPE full pitch tracker (ONNX, dynamic batch)",
        "source": "https://github.com/maxrmorrison/torchcrepe (torchcrepe/assets/full.pth, converted from https://github.com/marl/crepe)",
        "checkpoint": {"file": "full.pth", "package": f"torchcrepe {dist.version}", "sha256": digest}, "license": "MIT",
        "opset": 17, "weightsDtype": "float16", "computeDtype": "float32",
        "sampleRate": CREPE_RATE, "frameSamples": CREPE_FRAME, "hopSamples": CREPE_HOP, "bins": CREPE_BINS,
        "inputs": [{"name": "frames", "shape": ["N", CREPE_FRAME],
                    "note": "N is a dynamic batch axis. Each row is a 16 kHz frame already mean-removed and scaled to unit std (vocalPitch.ts normalizedFrame); the graph does not normalise"}],
        "outputs": [{"name": "activations", "shape": ["N", CREPE_BINS],
                     "note": "sigmoid activations per CREPE pitch bin: what pitchActivations returns for tiny, input to decodePitchPath"}],
        "parts": parts, "bytes": len(data), "sha256": sha256_of(data), "ops": ops,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
    print(f"{CREPE_FULL_DIR}: {len(data) / 1e6:.2f} MB in {[p['name'] for p in parts]}; ops {ops}")

    # Everything below runs on the files as shipped: reassemble the parts and check them against the manifest.
    shipped = b"".join((out / p["name"]).read_bytes() for p in parts)
    if sha256_of(shipped) != manifest["sha256"]:
        raise SystemExit("the staged parts do not hash to the manifest sha256")
    session = ort.InferenceSession(shipped, providers=["CPUExecutionProvider"])

    synth_audio, params = parity_audio_crepe()
    synth = normalized_frames(synth_audio, range(CREPE_PROOF_FRAMES))
    sets = {"synthetic": synth}
    if audio:
        real_audio = read_crepe_audio(audio)
        total = len(real_audio) // CREPE_HOP
        starts = [j * (total - CREPE_REAL_CHUNK_FRAMES) // (CREPE_REAL_CHUNKS - 1) for j in range(CREPE_REAL_CHUNKS)]
        sets["real"] = normalized_frames(real_audio, [s + k for s in starts for k in range(CREPE_REAL_CHUNK_FRAMES)])
    print(f"P1 SNR of the activations: ORT CPU (fp16-stored graph) vs torchcrepe fp32; {', '.join(f'{len(f)} {k}' for k, f in sets.items())} frames")
    want, got = {}, {}
    for name, frames in sets.items():
        want[name], got[name] = run_torch(fp32, frames), run_ort(session, frames)
        require_snr(f"P1 {name}", snr_db(want[name], got[name]))
    all_want, all_got = np.concatenate(list(want.values())), np.concatenate(list(got.values()))
    require_agreement("P2", all_want, all_got)
    for name in sets:
        if len(sets) > 1:
            require_agreement(f"P2 {name}", want[name], got[name])

    rounded_fp32 = crepe_torch(state, tensors)
    print("P3 SNR of the activations: torchcrepe fp32 with float16-rounded weights vs float32 weights")
    all_frames = np.concatenate(list(sets.values()))
    require_snr("P3", snr_db(all_want, run_torch(rounded_fp32, all_frames)))

    # Fixture: reference = torchcrepe in float64 on the rounded weights, i.e. what the shipped graph computes up to float32 error.
    picks = list(range(0, CREPE_PROOF_FRAMES, CREPE_FIXTURE_STRIDE))
    frames = synth[picks]
    reference = run_torch(crepe_torch(state, tensors).double(), frames, torch.float64, batch=8)
    print("P4 SNR of the activations: ORT CPU on the shipped graph vs the fixture reference (float64, rounded weights)")
    require_snr("P4", snr_db(reference, run_ort(session, frames)))

    batch = synth[:CREPE_BATCH]
    session.run(None, {"frames": batch})  # warm-up
    times = []
    for _ in range(3):
        t0 = time.perf_counter()
        session.run(None, {"frames": batch})
        times.append(time.perf_counter() - t0)
    print(f"timing: ORT CPU ({os.cpu_count()} cores), one batch of {CREPE_BATCH} frames: {min(times):.2f} s best, {sorted(times)[1]:.2f} s median of 3; "
          f"{min(times) / CREPE_BATCH * 1e3:.1f} ms/frame best")

    def sig(v):
        return float(f"{v:.6g}")

    fixture = {
        "model": CREPE_FULL_DIR,
        "input": {"kind": "synthetic", "sampleRate": CREPE_RATE, "samples": CREPE_SAMPLES, "frameSamples": CREPE_FRAME, "hopSamples": CREPE_HOP,
                  "frames": len(picks), "frameIndices": picks, "formula": parity_audio_crepe.__doc__.strip(), "params": params,
                  "frameRule": normalized_frames.__doc__.strip(), "audioSha256": sha256_of(synth_audio.astype("<f4").tobytes()),
                  "framesSha256": sha256_of(frames.astype("<f4").tobytes()),
                  "note": "framesSha256 hashes the little-endian Float32 bytes of the [frames, 1024] model input, row-major"},
        "reference": {"impl": "torchcrepe.Crepe('full') eval-mode forward in float64", "weights": "full.pth with every exported tensor rounded to float16 and back",
                      "bins": CREPE_BINS, "digits": 6, "argmax": [int(a) for a in reference.argmax(1)],
                      "activations": [[sig(v) for v in row] for row in reference]},
        "manifestSha256": manifest["sha256"],
    }
    path = stage / "crepe-full-parity.json"
    path.write_text(json.dumps(fixture, separators=(",", ":")) + "\n")
    print(f"{path.name}: {path.stat().st_size / 1e3:.0f} kB (staged)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="model", required=True)
    sub.add_parser("spleeter").add_argument("--checkpoint", required=True)
    sub.add_parser("crepe").add_argument("--weights", required=True)
    demucs = sub.add_parser("demucs")
    demucs.add_argument("--checkpoint")
    demucs.add_argument("--audio")
    demucs.add_argument("--stereo-fixture", action="store_true",
                        help="write only tests/fixtures/demucs-vocals-parity-stereo.json (needs torch and demucs; the shipped files stay as they are)")
    crepe_full = sub.add_parser("crepe-full")
    crepe_full.add_argument("--weights", required=True)
    crepe_full.add_argument("--audio")
    args = parser.parse_args()
    if args.model == "spleeter":
        export_spleeter(args.checkpoint)
    elif args.model == "crepe":
        export_crepe(args.weights)
    elif args.model == "demucs" and args.stereo_fixture:
        export_demucs_stereo_fixture(args.checkpoint)
    elif args.model == "demucs":
        ship(build_demucs, DEMUCS_DIR, "demucs-vocals-parity.json", args.checkpoint, args.audio)
    else:
        ship(build_crepe_full, CREPE_FULL_DIR, "crepe-full-parity.json", args.weights, args.audio)


if __name__ == "__main__":
    main()
