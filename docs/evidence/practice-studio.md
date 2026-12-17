# Piano61 practice studio verification

Measured on macOS with Node 26.11.1 and headless desktop Chrome against the Vite preview served from `dist/`.

| Area | Change | Evidence |
| --- | --- | --- |
| First-run tour | Added a four-step guided tour: what Piano61 is, find Middle C, finger numbers 1–5 on C4–G4, and the Listen / Wait for me / Play in time loop. It unlocks audio on **Hear** and starts Step 1. **Help** reopens it; completion persists. | `tests/browser/onboarding.spec.ts`; axe audit of the tour; `docs/user-guide.md` |
| Sound pack | Bundled an attributed stereo Salamander derivative: four velocity layers at 21 sampled roots, key-tracked across all 61 keys, looped tails and 115 release-noise zones. Corrected the original C4 mapping, which used MIDI 59 as the root. | 40.35 MB across 199 assets. All 7,747 key/velocity pairs resolve; every sample hash matches its manifest. |
| Audio quality | Measured the real engine graph: tuning, adjacent-key evenness, velocity monotonicity, pp–ff range, sustain decay against the full recording, release/steal/loop-seam clicks, headroom and pre-roll. | 20/20 checks, audio score 100%. `docs/evidence/audio-quality.json` |
| Song Lab | Moved analysis to a cancellable worker. Uploaded files and the built-in Sample Song both use the on-device Basic Pitch model; the built-in DSP transcriber is only a fallback. Added key, tempo, chords, note list, coach plan, acts and finger cues. | Eight-song benchmark 100% (melody F1 0.99–1.00, key 8/8, tempo 8/8, sections 8/8). The built-in sample yields 12 clean steps at 120 BPM in C Major. |
| Song Lab sung melody | Root cause of wrong tunes on sung songs: the melody came from Basic Pitch, a small multi-instrument model whose strongest pitch is the voice in only 44% of sung frames, plus a lead tracker limited to G3–G5 with no voicing decision, 46 ms early timestamps and no vibrato model. Sung songs now run Spleeter vocal separation (fp16, in-browser), CREPE-tiny pitch tracking at 10 ms with a Viterbi voicing path, and a key segmenter that keeps vibrato and gamaka on one key and corrects the recording's tuning. Basic Pitch reads the accompaniment for chords and bass. Songs without a sung line keep the previous path. | Two commercial sung songs (80 s and 5 min 22 s; audio stays private), scored against Demucs-separated vocals tracked by CREPE-full: sung frames on the right key 41.8% → 71.1% and 63.2% → 82.5%; note F1 (onset ±100 ms, exact key) 0.49 → 0.68 and 0.68 → 0.77. Review flags: 24–26% of sung notes still differ from the reference, most often short ones (45–48% of notes under 150 ms, 12–13% of notes over 300 ms). Flagging sung notes under 0.65 confidence, or under 150 ms and 0.8, marks 25–30% of notes and catches 56–61% of those that differ; 40–52% of flags fall on notes that match. Unflagged notes differ 13–15% of the time, against 23–25% with the previous 0.55 cut-off. Model parity: Spleeter mask within 1e-4 of TensorFlow, CREPE within 2e-3 of torchcrepe (`tests/unit/songModels.test.ts`). Synthetic benchmark 11/11; its synthetic vowel lead drops from 0.996 to 0.707 F1 because Spleeter, trained on real singing, separates only part of it. Analysis 0.31 s per audio second in Node on Apple M2 Max, one WebAssembly thread; in Chrome the 80 s song took 25 s and the 5 min 22 s song 95 s, with stage progress shown throughout. |
| Learning | 18 progressive lessons in four units, Listen / Wait / Play in time, hand selection, 50–100% speed, loops, stars and local progress. | `tests/unit/course.test.ts`, `tests/unit/session.test.ts`; browser lessons suite |
| Layout | Practice panels and the note highway fit without clipping at 1440×900, 1280×800, 1024×768 and 390×844. Song inputs collapse behind **Change song** after analysis. | Screenshot review at all four viewports; no panel overflow in the final layout |
| PWA | Relative manifest, maskable icons, and a service worker that resolves its shell from the registration scope. The `/Piano/` build reloads offline and keeps the pack/model in the content cache. | `npm run check:pwa`; `PW_CHANNEL=chrome npm run check:pages` (1/1) |
| Export rights | WAV exports from the Salamander-derived pack embed a RIFF `LIST/INFO` credit (artist, licence, source, software) so attribution travels with the file. | `tests/unit/midi-wav.test.ts` round-trips the INFO chunk through `decodeWav`. |
| First sound | The attack layer reaches Ready first; release tails continue loading in the background and make the content cache durable before their responses resolve. | Loader and engine deferred-load tests; Pages offline test requires all 199 assets after staging. |
| Release checks | Unit, browser, audio, song benchmark, PWA, axe, bundle and Core Web Vitals gates all pass. | 192/192 unit, 21/21 browser, 17/17 composite, 20/20 audio, 11/11 song checks + demo, 1/1 Pages PWA, 0 axe findings, 85.83 kB JS and 2.38 kB CSS Brotli, LCP 108 ms, CLS 0. |

## Reproduce

```sh
npm run check:fast
npm run check:coverage
PW_CHANNEL=chrome npm run test:browser
PW_CHANNEL=chrome npm run check:pages
PW_CHANNEL=chrome npm run check:audio
npm run check:songs
QUALITY_BROWSER=1 python3 tools/quality_score.py
python3 tools/plan.py check
```

Regenerate the compact derivative from the local S05 pack with `node scripts/build-practice-grand.ts` (FFmpeg with libsoxr required). With the full pack installed, switch presets in Settings to compare both in the same browser.

## Limits

The event benchmark uses bundled C5 samples and a controlled MP3. It does not establish accuracy on commercial mixes or subjective parity with a production piano. The physics, listening, rights and hardware gates for Yamaha voice 001 and physical iPad qualification remain open. In the local app (`npm run dev` / `npm run preview`), the same-origin YouTube audio helper resolves a video's public player response on this machine and feeds the audio to the on-device models; a static deployment has no helper and relies on the optional cloud service or a local upload. Users remain responsible for content rights, and YouTube may refuse a video. See [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies/).
