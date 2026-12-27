# Studio separation: evidence

What Studio separation gains over the standard separator, how it was measured, and where the measurement is weak. The user-facing guide is [../song-lab-studio.md](../song-lab-studio.md). The flag rule these numbers justify is in `src/learn/arrange.ts` (`STUDIO_PITCH_OFFSET`, `STUDIO_OFF_FRACTION`).

The evaluation scripts are not in this repo. They live in the private, gitignored eval folder (`private/song-eval/e2e/`). The commercial songs used in section 3 are not named and their audio is not committed.

## What is measured

Studio path: htdemucs_ft's vocals model, exported to ONNX with fp16-stored weights, separates true stereo 44.1 kHz input (a mono file passes the same channel twice). CREPE full, run on the same GPU, then tracks the pitch. If CREPE full fails, the Studio vocals are kept and CREPE tiny tracks the pitch. The standard path is Spleeter on 22.05 kHz mono with CREPE tiny.

Studio voice notes are flagged when the tracked pitch sits more than 0.35 semitone from the note (median), or when more than half the note's voiced frames are over 0.5 semitone off. Other notes keep the confidence rule.

## 1. End to end, the app's own pipeline

**What was run.** The app's own TypeScript pipeline (separation, pitch tracking, note building, flagging) on onnxruntime-node CPU, not the browser.

**Data.** 50 MUSDB18 7-second test excerpts (the musdb sample set).

**Truth.** CREPE full plus Viterbi on the isolated clean vocal stem, gated by periodicity >= 0.5 and level within 30 dB of the mix. Truth notes come from the app's own note builder (`melodyFromPitch`) applied to that truth track.

**Metrics.**

- Frame pitch: voiced truth frames within +/-50 cents.
- Note pitch correct: of the predicted notes that overlap a truth note, the share whose most-overlapping truth note has the same MIDI note.
- Note F1@50ms: onset within 50 ms and the same note. It uses every predicted and truth note.
- Flagged: the share of predicted notes that overlap a truth note that were flagged.
- Wrong notes caught by flags: the share of the wrong notes (among predicted notes that overlap a truth note) that were flagged.
- Unflagged wrong: wrong notes that were not flagged, as a share of predicted notes that overlap a truth note.

| Path | Frame pitch | Note pitch correct | Note F1@50ms | Flagged | Wrong notes caught by flags | Unflagged wrong |
|---|---|---|---|---|---|---|
| Standard (Spleeter + CREPE tiny) | 69.6% | 68.6% | 42.8% | 18.2% | 28.9% | 22.3% |
| Studio, CREPE tiny fallback | 81.8% | 77.6% | 56.7% | 20.7% | 45.9% | 12.1% |
| Studio (Demucs stereo + CREPE full) | 85.9% | 82.7% | 63.3% | 19.6% | 47.4% | 9.1% |

Reading it: at about the same share of notes flagged (18.2% against 19.6%), the flags catch 47.4% of wrong notes instead of 28.9%, and the share of scored notes that are wrong and unflagged falls from 22.3% to 9.1%.

**Caveats.**

- The truth uses the same CREPE full model as the Studio pitch tracker, which slightly favours Studio.
- MUSDB is mostly Western pop and rock, not the film music Song Lab is used on.
- Predicted notes that overlap no truth note are not scored (not as right, wrong or flagged), so the note-pitch and flag percentages cover only notes that fall where the truth has a sung note.
- Truth is automatic (a pitch tracker on a clean stem), not hand-checked.

## 2. Supporting experiments

These used Python reference implementations of the same models, scored against the same clean truth, on frame pitch accuracy. They explain design choices; they are not end-to-end figures.

**Stereo against mono input to the separator.**

| Pitch tracker | Stereo input | Mono input |
|---|---|---|
| CREPE tiny | 85.6% | 84.4% |
| CREPE full | 89.1% | 86.4% |

With CREPE full, stereo was better on 22 of 49 clips and worse on 11 (19 and 10 with CREPE tiny). This is why Studio feeds the separator both channels.

**Earlier comparison** (CREPE tiny on each separator's output): Spleeter 69.7%, htdemucs 79.3%, the clean stem 92.6%. The clean stem is the pitch tracker's own ceiling on this data.

**Test-time shift averaging** (shifts=2) scored 89.27% against 89.02% without it. It was rejected: twice the time for +0.25 points.

**Flag thresholds.** A sweep over the two thresholds showed only a trade-off between the share flagged and the share of errors caught, with no setting better on both, so 0.35 semitone (the median pitch offset) and 0.5 (a fraction: the share of voiced frames more than 0.5 semitone off) were kept. Two examples from the sweep:

| Median offset (semitones) / off-frame share | Flagged | Wrong notes caught | Unflagged wrong |
|---|---|---|---|
| 0.30 / 0.40 | 29.3% | 58.2% | 7.6% |
| 0.45 / 0.50 | 12.9% | 38.1% | 11.1% |

## 3. Four real songs from a library

Four commercial songs (Telugu and Hindi film music). **No ground truth exists for them**, so these rows show how the paths behave on real music, not how accurate they are. Voice-note counts and CPU time are totals across all four songs; CPU time is on onnxruntime-node (12-core Apple Silicon).

| Path | Voice notes | Flagged | CPU time |
|---|---|---|---|
| Standard | 1947 | 12.8% | 195 s |
| Studio with CREPE tiny | 1979 | 13.2% | 432 s |
| Studio with CREPE full | 1942 | 11.7% | 968 s |

### Earlier estimate

Before clean-truth scoring existed, the same four songs were scored against two automatic "silver" references: (a) htdemucs vocals, then torchcrepe full with Viterbi decoding and periodicity >= 0.5, and (b) the same on htdemucs_ft vocals. A note counted as measurable where both references agreed on its median pitch (95 to 96% of notes).

| Separator | Model and input | Notes with the correct pitch |
|---|---|---|
| Standard | Spleeter, 22.05 kHz mono | 88.3% |
| htdemucs vocals | htdemucs, 44.1 kHz mono | 95.4% |
| htdemucs_ft vocals | htdemucs_ft, 44.1 kHz mono | 95.8% |

On htdemucs_ft vocals, the old confidence rule flagged 29.6% of notes and the new rule 14.5%.

**This estimate is superseded by section 1.** Both references were themselves machine transcriptions made from mono input, so they can share errors with the thing they score. The clean-truth table is the number to quote.

## 4. Speed

Measured in headless Chrome on an Apple Silicon Mac:

- Demucs on WebGPU: about 0.4 s per 7.8 s segment.
- Session creation: about 0.8 s.

CREPE full has no browser timing in this work. On onnxruntime-node CPU (12 cores) it takes about 13 ms per frame; that is a Node CPU figure, and its speed in a browser was not measured. The section 3 CPU times are also Node CPU, not what a browser with WebGPU takes.

## 5. Memory

For a 10-minute stereo song in desktop Chrome, the renderer peaked between 2.65 GB and 2.87 GB with Studio on across the runs measured, against about 1.6 GB with it off. Not measured on an iPad. Very long songs may exceed what a tablet allows; the crash guard then turns Studio off (see the technical note in [../song-lab-studio.md](../song-lab-studio.md)).

## 6. Limits

- Not tested on a physical iPad.
- The reference is automatic, not hand-checked by a musician.
- Flagged notes still need a person's ear: **Review notes**, then **Hear original here**, **Hear piano** and **Confirm notes**, or **Ask AI** if it is set up.
- MUSDB excerpts are short (7 s) and mostly not in the style of Song Lab's songs; the four-song set has no truth.
- Truth and the Studio tracker share a model (section 1).

## Download size

The Studio pack is 162,970,401 bytes in total (about 163 MB): 88,544,087 for the Demucs model, 44,486,359 for CREPE full, and 29,939,955 for the three ONNX Runtime Web files (371,734 + 47,250 + 29,520,971). The panel's helper text rounds this to "about 165 MB".

## Reproduction

The scripts live in the private, gitignored folder `private/song-eval/e2e/`; they are not in this repo, and neither are the MUSDB18 clips or the library songs. In outline:

1. Build truth: CREPE full plus Viterbi on each clean vocal stem, gated by periodicity >= 0.5 and level within 30 dB of the mix, then `melodyFromPitch` on that track.
2. Run each path through the app's own TypeScript pipeline on onnxruntime-node CPU.
3. Score frames (+/-50 cents), notes (most-overlapping truth note), onsets (50 ms) and flags as defined above.

The model exports are made by `tools/export_song_models.py`. The unit tests in `tests/unit/` (`studio*.test.ts`) cover the separator, the pack loader, the crash guard and the fallbacks without this data.
