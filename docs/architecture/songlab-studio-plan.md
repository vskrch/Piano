# Song Lab Studio: plan for studio-grade transcription

Date: 2026-12-13. Status: proposed, not built. Readers: the owner, and the builder and reviewer agents who will run the tickets in section 9.

**Purpose.** Piano61 is a non-commercial, not-for-profit educational research project. It shows what AI can do in a creative field, and where people still matter. So the plan treats two things as part of the product:
- measuring what each AI stage contributes;
- showing the learner how the AI built each map.

## 1. Summary

**No system turns real songs into notes with 100% accuracy, so the model alone cannot guarantee that a learner never learns a mistake.**
- **The best published system** for turning singing into notes gets 80% of pitched notes right (COnP F1 0.798 on MIR-ST500, a Mandarin-pop test set), and its authors released no weights.
- **The best openly licensed model**, YourMT3+, scores 71.6 note onset F1 on the same test with the voice already separated, and 70.6 on the full mix.
- **No model reports results on Telugu, Hindi or Tamil film songs.**

**What to expect.** With better models, an honest automatic result on film songs is about **0.75–0.85 note F1**, and that is unproven until we measure it. Gate B's 0.90 in section 3 is provisional until the Phase 0 ceiling measurement (SL05), and 0.95 is a stretch goal.

**Learner safety rests on layers 2 and 3 below,** not on the model alone:

1. **A better automatic answer.** A cloud **Studio** pipeline runs server-class models: RoFormer vocal separation, stronger pitch tracking (CREPE full with FCPE, and RMVPE once its licence is cleared), a decoder that knows the tonic and the ornaments, and a beat grid.
2. **Honest confidence.** Every note carries a calibrated probability of being right, and any note below the release threshold is flagged. Launch target: at most 2% of reference notes in unflagged spans wrong or missing (M2).
3. **Checking by ear, with a second opinion.** A fast loop lets someone confirm or fix each flagged note (**Flags checked**). Before that, two helpers cut the work. A repeat-consistency resolver compares each flagged phrase with its repeats in the song. An optional Claude reviewer reads the pitch curve and the musical context and suggests a note with its reasons (section 8.1). Claude cannot hear audio, so it only suggests: it never clears a flag, and only a person does. A full phrase-by-phrase pass makes the map **Checked by you**, or **Verified by a teacher** when a musician does it. Each state says what it does and does not guarantee, and the plan measures how well people catch planted errors.

**Architecture: hybrid tiers behind one contract.**
- **Studio:** cloud GPU, used when the learner is online and has agreed to the upload.
- **Device:** today's TF.js models, used offline, without consent, or when Studio fails.
- **Basic:** last resort.

Every tier returns `SongAnalysis v2`. The note decoder is written once in TypeScript: it runs in the browser for Device and under Node in the Studio container. Arrangement, fingering and checking stay in the browser, so the app still plays and practises offline (MASTER_PROMPT: a network "cannot be required to play").

**Why not the alternatives:**
- **A commercial API.** None returns vocal notes, accompaniment notes and chords together. None publishes accuracy on this music. The closest one (Klangio) has no public price or terms. An adapter lets the owner benchmark one later.
- **On-device only.** iPadOS 26 Safari has WebGPU, but large models are unreliable on iPad memory, and older iPads have no WebGPU.

**The first spend is measurement:** a corpus that is rights-cleared and annotated by people. Without it no accuracy claim, including this plan's targets, can be checked.

**Running cost:** about $32–53 a month of GPU time for 100 songs a day, about $2–23 after Modal's free credit, plus $0–5 for the gateway. The corpus needs a quote.

## 2. Where accuracy is lost today

| Stage | Evidence (this repo, 2026-12-13) | What it means |
|---|---|---|
| Ground truth | Scores compare against Demucs vocals tracked by CREPE-full. That reference is itself a model output | Today's numbers are model-to-model agreement, not accuracy |
| Film songs | 71–83% of sung notes match that reference on two Telugu songs. Notes under 150 ms are wrong 45–48% of the time | Ornaments become wrong short notes |
| Pitch to key | Carnatic excerpts (SCMS): raw pitch matches 86.8% of voiced frames, but the chosen piano key matches only 46.0% (60.2% after tuning correction), per `docs/evidence/indian-melody.md` | Choosing the intended note from the pitch curve is the largest loss for Indian music |
| Synthetic mixes | 82.9% exact-key F1, against the 95% target already recorded in `docs/evidence/indian-melody.md` | Even clean cases miss the target |
| Separation | Spleeter 2-stem (2019). Current Mel-RoFormer models reach 12.08 dB vocal SDR on MUSDB18-HQ | Leftover instruments in the voice track become wrong notes |
| Pitch tracking | CREPE tiny, the smallest variant. CREPE full scores 91.1 raw pitch accuracy on MIR-1K (polyphonic) and 81.6 on MIR-ST500; RMVPE scores 95.4 and 89.3 | Larger and newer trackers are clearly better. RMVPE's weights need a licence first (section 7) |
| Timing | No beat grid, and the metre is assumed. Beat This! downbeat F is 27.6 on Carnatic music off the shelf, and 66.8 after fine-tuning | Bars and talas are guesses |
| Flags | Hand-set thresholds flag 25–30% of notes, yet 13–15% of unflagged notes are still wrong | Flags cost a lot and do not yet protect the learner |
| Cloud client (uncommitted, another agent) | Sends 22.05 kHz mono WAV in one synchronous 120 s request. Missing confidence defaults to 1 (`cloudTranscribe.ts:86`). Cloud tones carry a `source`, so `arrange.ts:302` skips them and every cloud melody step gets "Lead and note detectors disagree" (`arrange.ts:318`) | It discards the stereo that separation models use, exceeds serverless request limits, and its flags carry no information |

## 3. What studio grade means: targets and oracles

**Practice reference:** the notes a skilled teacher would write for a learner:
- the intended note of each held pitch, at its onset;
- ornaments as grace notes or slides;
- the singer's key, with the tonic (Sa) labelled.

SL01 fixes the exact annotation rules. The harness (SL02) measures every metric against practice references made by people (section 4), per repertoire slice.

**Statistics.**
- **Confidence bound.** Each gate is met on the **95% bootstrap confidence bound**, resampling whole songs: the lower bound for "≥" targets, the upper bound for "≤" targets.
- **Pooling.** M1 is gated per slice. M2 and M13 are gated pooled over all slices and reported per slice, because silent errors are rare and need thousands of notes.
- **Holdout.** Gates are judged on the **sealed holdout** (section 4).
  - The gate run returns only aggregate pass/fail metrics, never per-note errors, so nobody can tune on the holdout.
  - Reusing it at Gate A and Gate B is accepted on that basis.
  - Each gate gets at most 3 runs, and every run is logged. After the third failure, a third of the holdout is replaced with newly annotated songs before the next run.
  - Gate B also adds G1 test as fresh evidence.
- **Comparisons.** Comparisons between versions or tiers ("rises", "≥ Device + 0.05") use a paired bootstrap of the per-song difference on the same songs.

**Left hand at launch.** Gate A covers the melody (Easy). Medium and Full stay available in every tier. Until Gate A2 (M4, M7 and M13) passes, they carry the label "Left hand not yet measured: check it by ear", and bass and chord steps below their calibrated threshold are flagged.

| # | Metric | Oracle | Today | Gate A (launch) | Gate B (after training) | Stretch | Device (part of Gate A) |
|---|---|---|---|---|---|---|---|
| M1 | Melody note F1: onset within 50 ms and the same key, after undoing any practice octave shift | `mir_eval.transcription` | 0.71–0.83 (against a model) | ≥ Device + 0.05 on every slice | ≥ 0.90 | ≥ 0.95 | ≥ today's measured value |
| M2 | Silent errors: (wrong or extra unflagged steps + reference notes missed outside flagged spans) ÷ reference notes in unflagged spans | harness | 13–15% (approx.) | ≤ 2% | ≤ 1% | ≤ 0.5% | ≤ 3% |
| M3 | Flag burden: flagged steps ÷ all steps | harness | 25–30% | ≤ 15% | ≤ 10% | ≤ 5% | ≤ 25% |
| M4 | Chords, major/minor weighted chord symbol recall (WCSR) | `mir_eval.chord` | not measured | reported; Gate A2 ≥ 0.80 | ≥ 0.85 | ≥ 0.90 | reported |
| M5 | Beat F / downbeat F, plus the right metre | `mir_eval.beat` | not measured | beat ≥ 0.85; downbeats labelled "suggested" | downbeat ≥ 0.85 | ≥ 0.90 | — |
| M6 | Tonic and key, exact pitch class | harness | not measured | ≥ 95% | ≥ 97% | ≥ 99% | ≥ 90% |
| M7 | Bass note F1 | `mir_eval.transcription` | not measured | reported; Gate A2 ≥ 0.80 | ≥ 0.85 | ≥ 0.90 | reported |
| M8 | Studio time for a 5-minute song, p95, including cold start | gateway logs | (Device: 95 s in Chrome) | ≤ 90 s | ≤ 60 s | ≤ 45 s | as today |
| M9 | Studio jobs that return a valid map; every failure falls back to Device with a reason | gateway logs, Playwright | n/a | ≥ 99% | ≥ 99.5% | ≥ 99.9% | — |
| M10 | Cost per song | vendor bill | $0 | ≤ $0.03 | ≤ $0.02 | ≤ $0.01 | $0 |
| M11 | Verified maps: share of notes a second annotator agrees with | harness | n/a | ≥ inter-annotator agreement − 1 point | same | same | same |
| M12 | Catch rate: planted wrong notes corrected or flagged ÷ planted, separately for musicians and novice learners. Protocol: 5 songs × 20 planted errors (wrong key by 1–2 semitones, missing note, extra note, onset moved 150 ms or more); at least 8 musicians and 12 novices | usability study (SL28) | n/a | musicians ≥ 95%; novices measured | novices ≥ 90% | — | — |
| M13 | Left-hand silent errors: (wrong or extra unflagged bass and chord steps + reference bass notes and chord changes missed outside flagged spans) ÷ reference left-hand events in unflagged spans | harness | not measured | reported; Gate A2 ≤ 3% | ≤ 2% | ≤ 1% | reported |

**Reading the table:**
- Gate A is a **safety** launch: Studio must be clearly better than Device and must keep silent errors low. It does not promise 0.90 F1.
- If novices catch fewer than 90% of planted errors, a learner's own full pass is labelled **Checked by you**, and only a pass by a musician or teacher shows **Verified by a teacher**.
- **Gates are the owner's decision.** The Phase 0 ceiling measurement may show that a gate cannot be reached. Then the agent writes up the evidence and proposes a new value, but **only the owner may change a gate**, and the approval is recorded in section 12 (MASTER_PROMPT: do not "change acceptance thresholds unilaterally").

## 4. Ground truth: the SongLab Gold corpus

There is no public note-level dataset for Indian film songs, so we build one. It is the oracle for every ticket.

**Annotation format.** Phase 0 annotates in an external tool that exports notes, such as Tony or Sonic Visualiser, so measurement does not wait for app features. Song Lab's own annotator mode (SL20) comes later, as a convenience.

| Slice | Source | Sealed holdout minimum (splits are by song) | Dev |
|---|---|---|---|
| Telugu film | G2 | 8 songs, ≥ 1,200 melody notes | 5 songs |
| Hindi film | G2 | 8 songs, ≥ 1,200 notes | 5 songs |
| Tamil film | G2 | 8 songs, ≥ 1,200 notes | 5 songs |
| Devotional / light classical | G2, plus excerpts we annotate from Saraga's holdout part | 6 songs, ≥ 800 notes | 5 songs |
| Western pop | G2, plus MIR-ST500 labels if a rights review allows their YouTube audio | 6 songs, ≥ 800 notes | 5 songs |
| Instrumental lead (flute, violin, saxophone) | G2 | 6 songs, ≥ 800 notes | 5 songs |
| Solo piano | MAESTRO v3 test (CC BY-NC-SA, evaluation only) | 20 pieces | MAESTRO validation |
| Duets and chorus (tag across slices) | G2 | ≥ 300 overlapping notes | as found |

- **G2, the owner's private set.** The owner's own copies of real songs: **72 in all, 42 for the sealed holdout and 30 for dev**. It starts with the four now in `sample/`, which move to `private/`.
  - **Annotation:** two musicians annotate each song, covering melody, bass and chords. At roughly 3–5 hours a song, this is the largest cost.
  - **Use of dev:** ticket work tunes and checks on dev. The holdout is used only for gate runs.
  - **Handling:** the files stay in `private/`. They are never committed or shipped. Apart from the owner's own Cloudflare (R2) and Modal accounts, which process them as the Studio pipeline under the deletion rules in section 5.3, they go to no service. **No third-party transcription API ever receives G2.**
- **G1, commissioned (training data).** About 60 new film-style tracks of 1.5–3 minutes, sung by session singers from a written score with natural gamakas over full arrangements.
  - **Deliverables per track:** the mix, the stems, the score as MIDI, the intended notes and ornaments as the singer confirms them, the tonic and the tala.
  - **Rights:** a work-for-hire agreement grants training, evaluation and publication of results.
  - **Split:** train 40, dev 10, test 10.
  - It feeds Phase 4 and is the only set third-party APIs may be benchmarked on, together with rights-cleared G3.
- **G3, public research sets (per licence).**
  - Saraga: CC BY-NC-SA 4.0. It is split by artist into three parts that never share an artist or a recording:
    - **train**, the only part used for training;
    - **evaluation**, used by SL27, SL28, SL31 and the SL30 ablation, which may see per-note results;
    - **holdout**, used only in aggregate gate runs.
  - MAESTRO.
  - MIR-ST500 labels, after a rights review.
  - The existing synthetic benches.
  - SCMS stays denied until a rights review, because it derives from non-commercial audio.
- **Agreement.** Inter-annotator agreement is reported per slice. It is the real ceiling, and M11 is set from it.

## 5. Architecture

```
Browser (PWA, works offline)
  Song Lab → analyzeSong()
    ├─ Studio client ─→ Gateway (Cloudflare Worker) ─→ GPU job (Modal L4; RunPod as backup)
    │    audio → R2 by presigned PUT                       Python: stems, pitch, beats, chords
    │    polls the job ←──────────── result JSON ←───────  Node: the shared TS note decoder
    ├─ Device worker (TF.js WASM): offline, no consent, or Studio failed ── shared TS note decoder
    └─ Basic detector: last resort
         every tier returns SongAnalysis v2
              ↓
  arrange.ts (Easy / Medium / Full, fingering, flags) → check by ear → saved map (IndexedDB + OPFS)
```

**One decoder.** The decoder (`src/learn/melody.ts` and friends) turns pitch features into notes, tonic, ornaments, alternatives and flags. Python extracts features on the GPU. The same TypeScript decoder then runs in the browser for Device and under Node in the Studio container. Parity therefore holds by construction, and golden feature fixtures test it (SL24). Each tier has its own calibration table, because its features differ in quality.

### 5.1 Contracts

**`SongAnalysis v2`** is what a tier returns. It carries no user state.

```ts
interface SongAnalysisV2 {
  schema: 2;
  pipeline: { version: string; tier: "studio" | "device" | "basic"; models: Array<{ stage: string; name: string; sha256: string }> };
  audio: { durationMs: number; envelope: { hopMs: 10; data: string } }; // onset envelope, base64 uint8, for alignment
  tuning: { cents: number; tonic: { midi: number; p: number } };
  key: { label: string; p: number };
  scale: { pitchClasses: number[]; ragaCandidates?: Array<{ name: string; p: number }> }; // a soft prior, never a hard snap
  meter: { beatsPerBar: number; grouping?: number[]; tala?: { name: string; tradition: "hindustani" | "carnatic" | "film" | "western" }; p: number };
  beats: Array<{ ms: number; p: number }>; downbeats: Array<{ ms: number; p: number }>; bpm: number;
  sections: Array<{ startMs: number; label: string }>;
  melody: {
    source: "voice" | "lead-instrument" | "piano";
    notes: MelodyNote[];
    pitchCurve: { hopMs: 10; centsFromTonic: string; voicing: string }; // base64 int16 and uint8, drawn in check-by-ear
  };
  bass: Note[]; accompaniment: Note[];
  chords: Array<{ id: string; startMs: number; endMs: number; label: string; p: number; alt?: string[] }>;
  review: { threshold: number; leftHandThreshold: number; tonicThreshold: number; calibrated: boolean }; // one per pipeline version; the browser hardcodes no cut-off
  voiceStem?: { url: string; expiresAt: string }; // short-lived Opus; the browser stores it (section 5.5)
  warnings: string[];
}
interface Note { id: string; midi: number; startMs: number; durationMs: number; velocity: number; p: number } // id: unique and stable within one analysis, e.g. "m-0042", "b-0007"
interface MelodyNote extends Note {
  alt?: Array<{ midi: number; p: number }>;      // top alternatives for one-tap correction
  ornaments?: Array<{ kind: "slide-in" | "slide-out" | "oscillation" | "grace"; midi?: number; startMs: number; durationMs: number }>;
  betweenKeys?: boolean;                         // stable pitch 35–65 cents from the nearest key
  overlap?: boolean;                             // two voices at once
}
```

**`SongMap v1`** is what the browser saves, exports and imports. It wraps the analysis with the learner's work:

```ts
interface SongMapV1 {
  format: "piano61-songmap"; version: 1;
  audioSha256: string; analysis: SongAnalysisV2;
  edits: Array<{ op: "set-pitch" | "set-label" | "add" | "delete" | "move" | "resize" | "split" | "merge"; noteId: string; value?: unknown; at: string }>; // set-label corrects a chord
  checks: Record<string /* noteId */, { status: "confirmed" | "corrected"; by: "me" | "me+claude" | "imported"; at: string }>;
  state: "auto" | "flags-checked" | "checked-by-you" | "verified-by-teacher";
  importedFrom?: string; // the name the learner gave; an imported state is shown as a claim, never trusted
}
```

**Ids.** Edits and checks refer to note ids, and edits are applied in order:
- `add` mints a new id, `e-<uuid>`.
- `split` retires one id and mints two.
- `merge` retires its sources and mints one.
- A check on a retired id is dropped, so the new note must be checked again.
- Chord changes carry ids too (`c-…`), so left-hand checks work the same way.

**Parsing and the old schema:**
- Parsing is strict, like today's v1 parser. A malformed result falls back to Device with a reason. A malformed import is refused.
- One JSON Schema per contract, plus golden fixtures, is shared by the TypeScript, Python and Worker tests (SL06).
- Schema 1 stays accepted for bring-your-own endpoints. Its maps carry `calibrated: false` and show "This service gives no calibrated confidence: check every phrase before practising".

### 5.2 Job API and gateway

The API is job-based rather than one long request. Modal web endpoints cap requests at 150 s and then answer with a 303 redirect, which CORS breaks, and a cold start plus a 5-minute song can exceed that.

1. `POST /v2/jobs` with a Turnstile token, the byte size, the duration and the SHA-256 returns a job id, a presigned R2 `PUT` URL and a poll token.
2. The browser uploads the audio to R2, so it never passes through the Worker.
   - **Audio files** go up as they are, because the original keeps the stereo and the quality.
   - **Video files** never go up. The browser sends the decoded audio instead, as Opus through WebCodecs where available, otherwise as 44.1 kHz stereo WAV. A 10-minute WAV is about 106 MB, so that one path has a 110 MB limit.
3. `POST /v2/jobs/:id/start` starts the GPU function with the R2 key only.
4. `GET /v2/jobs/:id` reports `queued`, `running` (with stage and progress), `done` (with the result) or `failed` (with a reason). The browser polls every 2 s, backing off to 5 s.
5. `DELETE /v2/jobs/:id` cancels the job and deletes the audio.

**Gateway rules:**
- **Access:** every job needs a Turnstile token bound to an action. Per-IP and per-install daily quotas apply, as does a global daily cap. The vendor spend cap and maximum worker count are set as well.
- **Requests:** CORS allows only the exact origin `https://vskrch.github.io`.
  - Limits are 10 minutes and 100 MB, or 110 MB for a declared WAV.
  - The server checks the type, size and duration again after it decodes the file, whatever the client declared.
- **Kill switch:** it returns 503, and the browser falls back to Device and says why.
- **Logging:** the browser never sends file names. Logs hold only the job id, stage timings and model versions.

### 5.3 Privacy and data handling

- The audio lives only in R2. The GPU function receives the R2 key, not the bytes, so Modal's 7-day input/output retention never holds audio.
- The function deletes the audio in a `finally` block. An R2 lifecycle rule (1 day) is the backstop.
- The result JSON and the voice stem are each deleted after their own first fetch, or after 1 hour.
- **No training on user uploads.** Training uses only G1 and other licensed data.
- The consent card states all of this, and the learner confirms they may upload the recording.

### 5.4 Studio pipeline

| Stage | First choice | Second opinion or floor | Rights status (section 7) |
|---|---|---|---|
| 0 Decode | ffmpeg to 44.1 kHz stereo; computes the onset envelope | — | LGPL binary, server-side |
| 1 Route | Voice present? Solo piano? Instrumental lead? Picks the melody path. Solo piano goes to hFT-Transformer (NC), with YourMT3+ as a second opinion | — | ours / NC |
| 2 Separate | Mel-Band RoFormer vocals (Kim checkpoint: MIT on its card, 10.98 dB on the Multisong set) | SubRoformer (12.69 dB on MUSDB18-HQ by its README; weights unlicensed); Spleeter as the floor | Kim: review of training data |
| 2b Lead vs backing | Karaoke RoFormer used as a hint only | Flag overlaps instead | denied: no weights licence |
| 3 Vocal pitch | CREPE full (MIT) fused with FCPE (NC); agreement per frame becomes evidence. RMVPE joins once its rights are cleared | SwiftF0 (MIT code) | FCPE allowed (NC); RMVPE denied until licensed |
| 4–5 Tonic, scale and notes | The shared TS decoder under Node (section 5): tuning; Sa from the vocal pitch histogram plus drone and bass; scale; Viterbi over keys relative to Sa with a beat-aware duration prior; vibrato filter; ornaments; top alternatives | Evidence features from GAME (NC) and ROSVOT notes, from YourMT3+ vocals, and from our own note-boundary model trained on G1 and Saraga | ours / G1 / NC |
| 6 Accompaniment | YourMT3+ on the instrumental (onset F1 97.0 on MAESTRO, 84.1–84.6 on Slakh); bass from the bass stem | Basic Pitch (today's, Apache-2.0) | GPL code is fine server-side (not distributed); Apache-tagged weights pending a data review |
| 7 Beats and metre | Beat This! (MIT) plus a metre search over 3, 4, 6, 7 and 8 with groupings such as 3+2+2, each beat with a confidence | Tap to set the first beat | MIT |
| 8 Chords and key | Ours: from the transcribed bass and harmony notes plus chroma; key from melody and chords | BTC as a comparator | ours |
| 9 Sections | Ours: today's acts from self-similarity, snapped to the beat grid | — | allin1 denied: its weights licence is not stated, and it needs Demucs weights of unclear licence |
| 10 Calibrate | Isotonic regression per tier and pipeline version on G2 dev, and later G1 dev; emits `review` thresholds to meet M2 and M13 | — | ours |
| 11 Voice stem | Optional short-lived Opus of the separated voice, for check-by-ear | — | the user's own audio, deleted with the job |

Every model is pinned by SHA-256 and downloaded when the container is built, never stored in git. A new pipeline version ships only after it passes the corpus canary in SL11 and the owner approves the deploy.

### 5.5 Browser changes

- **Studio client.** `cloudTranscribe.ts` becomes the Studio client: v2 jobs, upload, progress per stage, cancel, a timeout per phase, the strict parser, and v1 kept for bring-your-own endpoints.
- **Alignment.** Browsers and ffmpeg trim MP3 encoder delay differently, by 0 to about 50 ms, which is the size of the onset tolerance. The client cross-correlates the server's onset envelope with its own decode, searching ±100 ms, and shifts every time. A weak correlation adds a warning and flags.
- **`arrange.ts`.** It uses chords, beats, bass, sections, alternatives, ornaments and calibrated `p` when they are present. Today's heuristics remain the fallback.
- **New flag reasons:**
  - "Between two keys"
  - "Fast ornament simplified"
  - "Two voices overlap"
  - "Off-scale note"
  - "Beat uncertain here"
  - "Tonic uncertain", which covers the whole map when Sa falls below `tonicThreshold`
- **Saved maps.** The `SongMap` goes in IndexedDB. The original audio and the voice stem go in OPFS, keyed by SHA-256, under a budget: the 10 most recent songs or 1 GB, evicted least-recently-used first. The browser calls `navigator.storage.persist()`. Checking by ear works offline while the audio is stored. If it was evicted, the app asks for the file again and matches it by SHA-256.

## 6. Indian music rules

- **Tonic per song, not A440.** Indian tuning is relative to the singer's Sa, so we estimate Sa and the tuning offset, show them, and let the user correct Sa. Tonic estimators reach about 90–93% on classical concerts (Gulati et al.). Nothing published covers film mixes, so G2 measures it.
- **Intended note versus ornament.** A note is a stable region held within 35 cents of a key for at least the minimum duration. Oscillation under 70 cents is vibrato and belongs to the note it surrounds; that threshold follows the svara-form analysis presented at DLfM 2024. Meend, kan and murki become slides or grace notes on the target note, which are dropped in Easy and shown in Medium and Full. A stable pitch 35–65 cents from any key can't be played on a piano, so it is flagged "Between two keys". The IIT Madras state-based method reports about 20-cent precision on constant-pitch notes, which supports these widths; SL13 tunes them on G2 dev.
- **Raga as a soft prior only.** Film songs mix ragas and borrow notes. The one raga-grammar correction result (ShrutiSense, 91.3%) comes from simulated data only. An off-scale note therefore needs stronger evidence and is flagged; it is never silently snapped to the scale.
- **Tala.** We search the metre and label downbeats "suggested" until the Gate B fine-tune. Learners can tap to set the first beat. The display names the tala and its tradition, for example Keherwa 8 (Hindustani), Adi 8 (Carnatic), Dadra 6, Rupak 7 (3+2+2) and Teentaal 16.
- **Duets and chorus.** No published method follows the lead singer as voices alternate or overlap. We take the dominant line and flag overlaps. Singer separation (UNMIXX, 2026; singer-informed separation, 2026) will be re-evaluated once its licences are clear.
- **Display.** Sargam names are shown relative to the detected Sa: Hindustani (Sa Re Ga with komal and tivra marks) or Carnatic (R1–N3), alongside Western names. Two modes:
  - **Easy key** sets Sa = C, the common teaching convention.
  - **Original key** plays along with the recording.
- **Lyrics are out of scope.** There is no Telugu or Hindi singing benchmark, Whisper is unreliable on sung low-resource languages, and the MMS aligner is CC BY-NC. We revisit this after Gate B.

## 7. Model rights policy

A model ships in Studio only when `docs/evidence/model-rights.md` records three things and all of them allow our use:
- the code licence;
- the weights licence;
- the training-data terms.

Unknown means deny, under the repo rule "Unknown rights default to deny".

**Owner decision (2026-12-13): Piano61 is for non-commercial use only.**
- Weights under a non-commercial licence are therefore allowed, subject to their other terms:
  - attribution on a model-credits screen and in a NOTICE file;
  - share-alike, which means weights we train on CC BY-NC-SA data and ship to browsers are released under CC BY-NC-SA;
  - no ads, paid features or sponsorship tied to these models.
- A licence that says "non-commercial" is a permission. **No licence at all is still a deny.**
- **Any later move to commercial use must first replace every row marked NC below.** That is a release gate, recorded here so it cannot be missed.

| Model | Code | Weights | Status |
|---|---|---|---|
| Spleeter, CREPE, Basic Pitch (shipped today) | MIT / MIT / Apache-2.0 | as code | allowed |
| Beat This! | MIT | MIT (the README notes some training files are copyrighted or CC-restricted) | allowed after review |
| Mel-Band RoFormer (Kim) | MIT | MIT on the card; training data not stated | review |
| YourMT3+ | GPL-3.0 (server-side use is not distribution) | Apache-2.0 tag; mixed training data | review |
| SwiftF0 | MIT | not stated | review |
| FCPE (pitch, RPA 96.8 on MIR-1K) | MIT | CC BY-NC-SA 4.0 | allowed (NC) |
| GAME (openvpi note transcription, ONNX export) | MIT | CC BY-NC-SA 4.0 | allowed (NC) |
| hFT-Transformer (solo piano, MAESTRO onset F1 about 97.4) | MIT | CC BY-NC-SA 4.0 | allowed (NC) |
| madmom chord, key and beat models | BSD | CC BY-NC-SA 4.0 | allowed (NC), as comparators |
| MuScriptor (multi-instrument) | MIT | CC BY-NC 4.0, gated, "primarily research" | review the gate terms (NC) |
| MERT, MuQ, Music Flamingo, MMS aligner | various | non-commercial | allowed for research arms (NC); no shipping need yet |
| ROSVOT architecture | MIT | shipped weights trained on M4Singer (NC) | allowed (NC); we also retrain on G1 |
| Saraga (data) | — | CC BY-NC-SA 4.0 | training and evaluation allowed (NC, share-alike) |
| CMR tala annotations (data) | — | CC BY-NC-ND 4.0 | evaluation only (no derivatives) |
| SubRoformer, BS-RoFormer (viperx), SCNet | MIT | not stated | deny until clarified |
| RMVPE | Apache-2.0 (Dream-High reimplementation, code only); the original repo has no licence file | released weights (yxlllc) have no licence | deny until the authors grant one, or we train our own |
| Karaoke fine-tunes (becruily, unwa, Gabox) | — | no licence | deny |
| Essentia, compIAM | AGPL-3.0 | various | deny in the service unless the owner accepts AGPL obligations (publishing the service source); this does not depend on commercial status |

## 8. Checking by ear

This loop is what makes the learner safe, so it is a first-class feature, not a settings page.

- **Check flagged notes.** One flag at a time, in song order. Each card offers:
  - a loop of the phrase (the step ±1.5 s) at 100%, 75% or 50% speed;
  - a choice of original, voice only or piano;
  - the pitch curve drawn over the key lanes;
  - the top alternatives as one-tap buttons;
  - corrections: play the right key, or add, delete, move, resize, split or merge notes;
  - **Sounds right** to confirm.
- **Check the whole song.** A phrase-by-phrase pass over every step, flagged or not, with the same tools.
- **Slow playback.** It uses an `<audio>` element with `preservesPitch`, which iPadOS 17.2+, Chrome and Firefox support. It is not routed through an `AudioContext`, because WebKit bug 311000 drops pitch preservation there, and the bug was reopened in 2026-06. If we ever need a worklet, signalsmith-stretch (MIT) is the fallback; Rubber Band (GPL) and SoundTouch (LGPL) are not.
- **States.** The app always shows what each state means:
  - **Auto:** "unchecked notes may be wrong; about N in 100 are", where N is the measured M2 for this tier. Medium and Full add the left-hand figure from M13, or "Left hand not yet measured" before Gate A2.
  - **Flags checked:** every flag cleared. The same residual-error sentence applies to the notes nobody checked.
  - **Checked by you:** a full pass by the learner.
  - **Verified by a teacher:** a full pass the learner marks as done by a musician or teacher.
- **Practice safety.** An unchecked flagged step is drawn dashed, labelled "Check first", and left out of scoring until it is checked. This is on by default.
- **Sharing.** Maps export and import as `SongMap` JSON, MIDI and MusicXML, so a teacher can check a song once and pass it to a student. An imported state is shown as a claim ("checked by <name>"), never as fact.
  - **Matching the audio.** A student's copy of the song is often a different file, so an import matches by SHA-256 first, then by aligning onset envelopes over ±5 s.
  - **Weak match.** A weak alignment shows a warning and asks the student to confirm by ear. With no match, the map opens without audio until the student picks a file. There is no public song library, because a transcription of a copyrighted song is a derivative work.

### 8.1 Second opinions on flags: repeats first, then Claude

**What Claude can and cannot do.** Claude models take text and image input and return text. They take no audio ("All current models support text and image input, text output", models overview, seen 2026-12-13). Claude therefore cannot listen to a flagged note. It can read what the pipeline measured and judge it musically:
- a plot of the phrase: the pitch curve over the key lanes, the beat grid, the candidate notes;
- the tonic and scale;
- the confident notes around the flag;
- the same phrase where it repeats elsewhere in the song (pallavi, chorus);
- the chord underneath.

That is the judgment a teacher makes when reading a pitch trace, and it can explain itself.

**The order, cheapest first:**
1. **Repeat-consistency resolver (SL26, no LLM).** Songs repeat phrases. Align the repeats with self-similarity and let the confident notes in the other repeats vote on the flagged one. This is deterministic and free.
2. **Claude reviewer (SL27, optional).** For flags still open, Claude returns structured JSON (`output_config.format`, schema-validated) for each flag: `{ choice: "keep" | "alt" | "ornament" | "cannot-tell", midi?, confidence, reason }`.
   - The `reason` is one plain sentence a learner can check by ear, for example "In the second chorus this phrase is E–G–A; this looks like a slide into G".

**Guardrails, because Claude can be confidently wrong without hearing the audio:**
- **A suggestion, never a decision.** Claude's answer appears only on the check card. It never changes `p`, `review.threshold` or any flag. A flagged note clears only when a person confirms or corrects it by ear.
- **No pre-selected answer.** On the check card, Claude's suggestion appears after the learner has heard the phrase once, and it is never pre-selected, to limit automation bias. A confirmation or correction made after reading a suggestion is stored as `by: "me+claude"`, so the map records where each decision came from.
- **Server-side key.** The Anthropic API key lives only in the gateway (a Worker secret), never in the browser.
- **No open proxy.** Every call needs a Turnstile token.
  - The gateway accepts only schema-validated numbers: note ids, MIDI values, times, a bounded pitch-curve slice, the tonic and the scale. It accepts no free text and no images.
  - The server renders the plot itself (resvg-wasm in the Worker, or the GPU function) and builds the prompt from a fixed template, with `max_tokens` capped.
- **Limits.** Calls are on demand ("Ask Claude" on a card), with per-install and global daily caps and a monthly spend cap.
- **Offline.** There is no network, so the button is hidden; nothing else changes.

**BYOK option in the browser (built).** Song Lab now has an optional "Ask AI" on the check card that calls any OpenAI-compatible chat endpoint straight from the browser, with the learner's own base URL, model and key (stored in `localStorage` only). It differs from the guardrails above in these ways:
- **Key.** The base URL, model and key are stored in this browser's `localStorage`, not in a gateway. A key with a spending limit is the only protection.
- **Offline.** The button is not hidden offline. The request fails and the card shows a readable message.
- **Provenance.** No `by: "me+claude"` is recorded; the map does not note that a decision followed a suggestion.
- **Heard.** "Heard" means any play of the Original recording; the app does not check that the learner listened to this passage.
- **Clearing a flag.** Ask AI never changes a note itself, and its suggestion is never pre-selected. Pressing "Use X" is the learner deciding and does clear the flag, the same as Confirm notes. "Use" is hidden on a step with more than one note.

It keeps these: it receives note names, beat lengths, the key, Sa and the tempo, plus the repeats of the phrase and note use from the repeat check, never audio, a file name or a title, and it sends no plot, so it judges from melodic context alone. The gateway design in this section stays the route for a hosted key. See `docs/song-lab-second-pass.md`.

**Privacy.** Claude receives derived features (the plot, numbers and note names), never audio, and never the file name or title. Anthropic says API inputs and outputs are not used for training by default (privacy page dated 2026-08-18). That page states no retention period, so SL04 records Anthropic's retention terms before launch. The consent card names Anthropic as a processor for "Ask Claude".

**Model and cost.** The default is Claude Opus 5.5 at `medium` effort, with server-side refusal fallbacks enabled. SL27 also measures Sonnet 5.5 and Haiku 5.5, so the owner can choose by measured accuracy and cost. Per-flag cost is an estimate until SL27 measures it:
- **Input:** about 1.5k tokens. A 1,200 × 420 px plot costs 645 visual tokens (⌈w/28⌉ × ⌈h/28⌉), plus text. About 3k more tokens of song context are cached.
- **Output:** about 0.6–1.6k tokens, including thinking.
- **Per flag:** about $0.02–0.04 on Opus 5.5 ($4 / $20 per MTok), $0.01–0.02 on Sonnet 5.5 ($2 / $10), and about $0.001 on Haiku 5.5 ($0.10 / $0.50).
- **Avoid pre-reviewing every flag** of every song: 65 flags × 3,000 songs on Opus 5.5 would cost about $3,900–7,800 a month. On demand, Claude is paid for only where a learner is actually stuck. The Batch API is 50% cheaper but asynchronous, which suits only an optional overnight pre-review.

**Oracles.**
- **Accuracy (reported):** Claude's choice on flagged notes is scored against the reference and compared, by paired bootstrap, with two baselines: "take the top alternative" and SL26's repeat vote.
  - The evaluation set is Saraga's evaluation part plus G1 dev once it exists.
  - G2 dev is added only if the owner approves decision 8.
  - The sealed holdout is never used, because Claude takes no part in gated metrics.
- **Ship rule:** the suggestion UI ships only if the second usability study (SL31) shows two things:
  - with suggestions, novices catch at least as many planted errors as without, including planted errors where Claude is wrong;
  - the median time per flag falls.

### 8.2 Showing the work

The project's purpose is to show what AI does in music, so every map explains how it was made.

- **"How AI made this map" panel.** It lists each stage in order, with:
  - the model, its version, its licence and its authors (this doubles as the model-credits screen that section 7 requires);
  - what the stage changed. Example: "Voice separation isolated the singer → pitch tracking found 412 notes → 65 flagged → repeats resolved 18 → you checked 47, fixed 9 (3 after Claude's suggestion)".
- **Listen to each stage.** "Hear what the separation model heard" plays the voice stem. "Hear the AI's notes" plays the raw transcription before arrangement, next to the final map.
- **Where people mattered.** The panel counts human decisions, so a learner sees what the AI got right, what it got wrong, and where judgment by ear made the difference.
- **Ablation study (SL30).** For the research write-up, the harness turns each layer on one at a time on the same songs (G2 dev and Saraga's evaluation part, never the holdout) and reports the change in M1, M2 and M3, with confidence intervals. The layers are:
  - the separator upgrade;
  - the pitch fusion;
  - the tonic- and ornament-aware decoder;
  - calibration;
  - the repeat resolver;
  - Claude's suggestions, measured through human checking time;
  - the human check itself.

  The result is a plain table of what each AI layer, and the people, contributed.

## 9. Phases and tickets

Every ticket must pass:
- the repo gates: `check:fast`, coverage ≥ 90% on project and changed lines, the size budgets, `check:a11y` and `check:pwa`;
- a reviewer APPROVE;
- from SL02 on, an eval-harness run in which no slice gets worse beyond its confidence interval.

Code under `services/` adds pytest with ≥ 90% coverage, a scan of the Python lockfile with osv-scanner, Worker tests in Miniflare, and gitleaks over `services/`.

**Running the tickets:**
- **Approval.** These tickets are not yet in `plan/tickets.json`. After the owner approves this plan, they are added with `tools/plan.py` as a new SongLab epic. They depend on no blocked ticket (S02, S07, E10, K04, R01, R03, R05, R06 in `plan/state.json`). Their phase placement under MASTER_PROMPT's phase rules is decision 6.
- **Bundle budget.** The main JS bundle has about 4 kB of headroom (85.83 of 90 kB). The Studio client, `SongMap` import and export, MusicXML and check-by-ear load as lazy chunks.
- **Parallel work.** Builders run in parallel only on disjoint files.
- **Owner actions.** A ticket marked **Owner** includes purchases, contact with third parties, deploys or publishing. Agents only draft and prepare these; the owner does them.

### Phase 0: measure (blocks everything else)

| ID | Ticket | Depends on | Done when (oracle) | Size |
|---|---|---|---|---|
| SL00 | Review and land, or replace, the uncommitted bring-your-own cloud client as the schema 1 path. Missing confidence counts as uncalibrated, not 1. Cloud melody steps no longer all get "Lead and note detectors disagree". Its maps say "check every phrase" | — | Reviewer APPROVE; unit tests on v1 flag behaviour and the uncalibrated banner | S |
| SL01 | Practice-reference annotation guide: intended note, ornaments, octave, tonic, tala, duets, bass and chords | — | Two musicians annotate the same 3 songs; agreement measured, ≥ 97% on M1 | M |
| SL02 | Evaluation harness `tools/songlab_eval` (Python with `mir_eval`): M1–M7, M11 and M13 per slice and per tier; bootstrap confidence intervals; calibration curves; JSON evidence; a gate mode that prints only aggregate pass/fail for the holdout; CI runs a public subset | SL01 | Reproduces today's numbers on the local songs; golden-file tests pass | M |
| SL03 | **Owner:** G2 annotation (hire annotators, move the songs into `private/`, external tool) and G1 commission (contract with a written rights grant) | SL01 | G2 dev and the sealed holdout meet the section 4 minimums; G1 contract on record | X |
| SL04 | Rights register `docs/evidence/model-rights.md`. **Owner:** sends licence requests that agents draft to the authors of RMVPE, SubRoformer and the RoFormer checkpoints with no weights licence | — | One row per candidate, linked to its primary pages, checked by the reviewer; every request and reply on record | S |
| SL05 | Ceiling bake-off of candidate stacks on G2 dev and G3, including denied models run privately only to measure the ceiling, ending in an ADR that names the stack we may ship. **Owner:** gets vendor quotes; third-party APIs run only on G1 or rights-cleared G3 | SL02, SL03 (G2 part), SL04 | Evidence JSON plus the ADR; gate changes proposed to the owner, never applied by an agent | L |

### Phase 1: Studio service

| ID | Ticket | Depends on | Done when (oracle) | Size |
|---|---|---|---|---|
| SL06 | Contracts `SongAnalysis v2` and `SongMap v1`: TypeScript types, JSON Schema, golden fixtures (valid ones and 30 malformed) | SL05 | The TS, Python and Worker parsers agree on every fixture | M |
| SL07 | Gateway Worker: Turnstile, quotas, caps, CORS, R2 presign, job state, kill switch. **Owner:** creates the accounts and approves the deploy | SL06 | Miniflare tests refuse a missing token, a replay, an over-quota job, oversize audio and a wrong origin | L |
| SL08 | GPU pipeline v1: stages 0–3 and 6–11, the shared TS decoder under Node, pinned models, deletion in `finally`. **Owner:** approves the deploy | SL05, SL06 | Container tests pass on fixtures; M1 ≥ Device on G2 dev for every slice; M8 measured | L |
| SL09 | Browser Studio client: jobs, upload (with audio extracted from video), progress, cancel, alignment, saved maps and audio in OPFS, fallback reasons | SL06 | Unit tests plus Playwright against a mock gateway (success, 429, 503, timeout, malformed, cancel, eviction) | L |
| SL10 | `arrange.ts` reads the v2 fields and `SongMap` edits and checks | SL06 | Unit tests; `check:songs` unchanged for v1 and Device | M |
| SL11 | Operations: dashboards without audio, spend alerts, canary on the corpus before any rollout, rollback. **Owner:** runs the rollback rehearsal and every rollout | SL07, SL08 | A rehearsed rollback; the canary blocks a worse model | M |

### Phase 2: accuracy on Indian music (tuned and checked on G2 dev; gates on the sealed holdout)

| ID | Ticket | Depends on | Done when (oracle) | Size |
|---|---|---|---|---|
| SL12 | Tonic, tuning and scale estimation in the shared decoder | SL03, SL08 | M6 ≥ 95% (Studio) and ≥ 90% (Device) on G2 dev | M |
| SL13 | Decoder that tracks ornaments and the tonic, with alternatives | SL12 | On every Indian slice M1 rises by more than its confidence interval, and no slice falls | L |
| SL14 | Beat grid aware of metre and tala, with confidence per beat and a user override | SL08 | Beat F ≥ 0.85 on G2 dev; downbeats labelled "suggested" | M |
| SL15 | Confidence calibration per tier and pipeline version, for melody and left hand | SL03, SL13 | M2 and M3 at the Gate A values for Studio and Device on G2 dev; M13 reported | M |
| SL16 | Content router: solo piano, instrumental lead, voice | SL08 | Router right on ≥ 98% of corpus songs; piano slice M1 reported | M |
| SL24 | Device parity: the same decoder, tonic rules and calibration in the browser worker, with shared golden feature fixtures | SL13, SL15 | The decoder gives identical notes from the same features in the browser and in Node; Device column of Gate A met on G2 dev | M |
| SL25 | Left-hand accuracy: chord decoder and bass-stem notes tuned on G2 dev | SL08, SL15 | M4 ≥ 0.80, M7 ≥ 0.80 and M13 ≤ 3% on G2 dev | M |

**Gates:**
- **Gate A** means the Gate A and Device columns of section 3 are met on the sealed holdout. M12 comes from the SL28 study. Studio launches to learners only after Gate A and the owner's approval.
- **Gate A2** means M4, M7 and M13 are met on the sealed holdout. The "Left hand not yet measured" label is dropped per tier, only for a tier whose M13 has passed its gate.

### Phase 3: checking by ear and Indian display (can run alongside Phase 2)

| ID | Ticket | Depends on | Done when (oracle) | Size |
|---|---|---|---|---|
| SL17 | Check flagged notes and check the whole song: slow loop, voice stem, pitch curve, alternatives, the edit operations. Agents build a planted-error test mode and the M12 protocol kit | SL06 | Playwright at iPad size; 0 serious axe findings; tried on the owner's iPad; the protocol kit passes a dry run | L |
| SL18 | Map states, practice safety, export and import (`SongMap`, MIDI, MusicXML) | SL17 | Round-trip tests; unchecked flags are never scored; an imported state is shown only as a claim | M |
| SL19 | Sargam names, Sa override, easy-key and original-key modes, tala name and tradition | SL12 | Unit tests and a visual check | M |
| SL20 | Annotator mode with two-annotator agreement, replacing the external tool for later annotation | SL17 | It exports practice references that SL02 reads | M |
| SL26 | Repeat-consistency resolver in the shared decoder: align repeated phrases, let confident repeats vote on flagged notes | SL13, SL15 | M3 falls with M2 no worse on G2 dev (paired bootstrap) | M |
| SL27 | Claude flag reviewer (section 8.1): gateway "Ask Claude" endpoint with the key as a Worker secret, Turnstile, a numeric-only input schema, server-side plot and prompt, structured output, caps, check-card UI, usage logging. **Owner:** creates the Anthropic account, sets the spend cap and approves the deploy | SL17, SL26, SL07, SL02 | Accuracy reported against both baselines; abuse tests refused (no token, free text, an image, oversize input); measured cost per flag recorded; UI ships only on SL31's ship rule | M |
| SL28 | **Owner:** usability study. Recruit ≥ 8 musicians and ≥ 12 novices and run M12 with the SL17 kit on excerpts from Saraga's evaluation part (CC BY-NC-SA, attributed), or on G1 once it exists; never on G2 or any holdout | SL17 | M12 measured to the section 3 protocol | M |
| SL29 | "How AI made this map" panel, model-credits screen and NOTICE file, per-stage listening (lazy chunk) | SL10, SL17 | Unit tests on the stage counts; every shipped model credited with its licence; 0 serious axe findings | M |
| SL30 | Ablation study and research report in `docs/evidence/`, run on G2 dev and Saraga's evaluation part, never the holdout. **Owner:** decides whether and where to publish it beyond the repo. The Claude layer is reported once SL31 is done | SL15, SL26, SL28 (SL31 for the Claude layer) | Per-layer change in M1, M2 and M3 with paired-bootstrap intervals, reproducible from one harness command; no G2 audio or per-song G2 detail in the report | M |
| SL31 | **Owner:** second usability study. With the same participants and protocol as SL28 on Saraga's evaluation part, compare checking with and without Claude suggestions, including planted errors where Claude is wrong | SL27, SL28 | Section 8.1 ship rule decided with evidence: novice catch rate with suggestions ≥ without, and median time per flag lower | S |

### Phase 4: train on our own data

| ID | Ticket | Depends on | Done when (oracle) | Size |
|---|---|---|---|---|
| SL21 | Train the note-boundary model on G1 train plus synthetic gamaka augmentation | SL03 (G1 part), SL13 | M1 and M2 at the Gate B values on G1 dev and G2 dev, with no slice falling | X |
| SL22 | Fine-tune Beat This! on G1 train tala labels only | SL03 (G1 part), SL14 | Downbeat F ≥ 0.85 pooled over the film slices of G1 dev and G2 dev; the harness CI job keeps it from regressing | L |
| SL23 | Device tier model upgrade where measured feasible (ONNX Runtime Web with WebGPU, desktop first; iPad only if memory-stable) | SL24 | Device M1 rises beyond its confidence interval; no iPad crash in 20 runs | L |

**Gate B** means the Gate B column is met on the sealed holdout and on G1 test. A stretch value counts only once the owner accepts it as a gate.

**Rough schedule, single builder:** Phase 0 takes 2–4 weeks plus the G2 annotation time. Phase 1 takes 3–5 weeks, Phase 2 4–6 weeks, Phase 3 3–4 weeks in parallel, and Phase 4 6+ weeks after G1 arrives. These are estimates, not commitments.

**Where the code goes:**
- `services/studio/`: the Python pipeline, with its own CI job.
- `services/gateway/`: the Worker.
- `tools/songlab_eval/`: the evaluation harness.

The Pages workflow does not change. `src/learn` stays free of React.

## 10. Costs

| Item | Basis | Monthly |
|---|---|---|
| GPU | 3,000 songs a month. 45 s each: 3,000 × 45 × $0.000206 (L4) = $27.81, plus 1 CPU core ($1.77) and 8 GiB of RAM ($2.40) = **$31.98**. With 30 s of cold-start overhead each (75 s): $46.35 + $2.95 + $4.00 = **$53.30**. Modal's $30 free credit brings this to about $2–23 | $32–53 |
| GPU, alternative | RunPod 24 GB class at $0.75/h, CPU and RAM included: 3,000 × 45–75 s | $28–47 |
| Gateway | Cloudflare Workers free tier, or $5 paid; Turnstile free; R2 at $0.0185/GB-month with free egress | $0–5 |
| Claude reviewer (optional) | On demand: about $0.02–0.04 a flag on Opus 5.5, $0.01–0.02 on Sonnet 5.5, about $0.001 on Haiku 5.5 (estimates, section 8.1). Example: 1,000 "Ask Claude" taps a month on Opus 5.5 is about $20–40 | capped by the owner |
| Corpus (one-off) | G2: 72 songs × 2 annotators × 3–5 h = about 430–720 annotator-hours (melody, bass and chords). G1: about 60 commissioned tracks | needs a quote |

Avoid any host whose default keeps an idle GPU warm for 15 minutes (Hugging Face Inference Endpoints, Baseten defaults). At this traffic those cost about $580–610 a month.

Prices were checked on the vendors' pages on 2026-12-13, and the GPU seconds per song are an estimate. SL08 measures them on the real pipeline.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Weights licences: several strong models have no licence at all; non-commercial ones bind us to non-commercial use | Rights register (SL04); unlicensed models measured privately, never shipped; licence requests; train our own on G1 and Saraga |
| No film-song benchmark exists, so published numbers will not hold | The G2 corpus; gates confirmed by the owner after SL05 |
| The corpus costs money and takes weeks | Start SL01 and SL03 on day one; G2 first because it unblocks Phases 0–2 |
| Learners miss errors when checking by ear | M12 measured; full-pass states are labelled by who checked; residual error is stated |
| Tonic or octave errors shift a whole song | Sa confidence plus user override; a whole-map "Tonic uncertain" flag |
| A burnable endpoint or a runaway bill | Turnstile, quotas, global cap, vendor spend cap, kill switch |
| Cold starts push past the time target | Job API with honest progress; keep the warm window to seconds; measure in SL08 |
| Too many flags tire the learner | M3 is a gate; calibration trades flags against silent errors with evidence |
| iPad memory and WebKit bugs | Studio does the heavy work; Device stays light; slow playback avoids AudioContext; OPFS budget |
| Another agent is committing in this repo | SL00 lands its cloud client first; one builder per file set |
| Claude suggestions are confidently wrong, and learners follow them | Evidence only; never pre-selected; shown after listening; M12 measured with planted Claude errors |
| LLM cost runs away | On demand only; per-install, global and monthly caps in the gateway |
| Non-commercial licences are forgotten if the app's status changes | Section 7 gate: replace every NC row first; credits screen and NOTICE file |

## 12. Decisions for the owner

1. **Hosting budget and accounts.** Modal (recommended) or RunPod, plus Cloudflare. Keys go into those dashboards, never into the repo.
2. **Corpus.** Supply 72 songs and hire annotators for G2, about 430–720 annotator-hours; this unblocks everything. Commission G1; this unblocks Gate B. This is the largest cost and the only way to prove accuracy.
3. **Commercial status. Decided by the owner on 2026-12-13: non-commercial use only.** Non-commercial weights are allowed under their terms (section 7). Going commercial later requires replacing them first.
4. **How Studio is offered.** Recommended: ask once, on the first analysis, with a clear consent card, and remember the answer. The alternative is to keep it in settings only.
5. **Data rules.** Confirm: no training on user uploads, no public song library, and audio deleted after each job.
6. **Ticket placement.** Add the SL tickets to `plan/tickets.json` as a SongLab epic, and decide where they sit relative to MASTER_PROMPT's phase rules.
7. **Gate changes.** Approvals for any gate change go here, with the evidence: none yet.
8. **Claude reviewer.** Create an Anthropic account and set a monthly spend cap. Choose the model after SL27 measures accuracy and cost; Opus 5.5 is the default. Decide whether derived G2 features (plots and note lists, never audio) may go to Anthropic for evaluation.

## 13. Sources (seen 2026-12-13)

- Mel-RoFormer separation and vocal transcription: https://arxiv.org/abs/2409.04702
- YourMT3+: https://arxiv.org/abs/2407.04822, https://github.com/mimbres/YourMT3
- RMVPE: https://arxiv.org/abs/2306.15412; code and weights: https://github.com/Dream-High/RMVPE, https://github.com/yxlllc/RMVPE
- SwiftF0 and pitch benchmark: https://github.com/lars76/swift-f0, https://arxiv.org/abs/2508.18440
- ROSVOT: https://arxiv.org/abs/2405.09940, https://github.com/RickyL-2000/ROSVOT
- SubRoformer: https://arxiv.org/abs/2611.08130
- Separation checkpoints: https://github.com/ZFTurbo/Music-Source-Separation-Training/blob/main/docs/pretrained_models.md, https://huggingface.co/KimberleyJSN/melbandroformer
- Beat This!: https://arxiv.org/abs/2407.21658, https://github.com/CPJKU/beat_this
- Beat tracking on Carnatic music: https://arxiv.org/abs/2509.11241
- FTA-Net Carnatic and SCMS: https://transactions.ismir.net/articles/10.5334/tismir.137
- Saraga: https://zenodo.org/records/4301737
- Tonic identification (Gulati et al.): https://compmusic.upf.edu/node/323
- ShrutiSense: https://arxiv.org/abs/2508.01498
- Singer separation: https://arxiv.org/abs/2601.12802, https://arxiv.org/abs/2608.14516
- `preservesPitch`: https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/preservesPitch; WebKit bug 311000: https://bugs.webkit.org/show_bug.cgi?id=311000
- Modal pricing, limits and retention: https://modal.com/pricing, https://modal.com/docs/guide/webhook-timeouts, https://modal.com/docs/guide/security
- RunPod: https://docs.runpod.io/serverless/pricing
- Cloudflare Workers, R2, Turnstile: https://developers.cloudflare.com/workers/platform/pricing, https://developers.cloudflare.com/r2/pricing, https://developers.cloudflare.com/turnstile
- WebGPU support: https://web.dev/blog/webgpu-supported-major-browsers, https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-in-safari-26-beta/
- Music.AI pricing: https://music.ai/pricing; Klangio API: https://klang.io/api
- Claude models, input types and prices: https://platform.claude.com/docs/en/about-claude/models/overview; vision limits and image token cost: https://platform.claude.com/docs/en/build-with-claude/vision
- Anthropic training policy for API data: https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training
- FCPE: https://arxiv.org/abs/2509.15140, https://huggingface.co/ChiTu/FCPE; GAME: https://github.com/openvpi/GAME/releases; hFT-Transformer: https://github.com/sony/hFT-Transformer
