# Song Lab: Studio separation

Studio separation is an optional switch in Song Lab, under the upload button, labelled **Studio separation (most accurate)**. It is off until you turn it on.

## What it does

Song Lab first pulls the singing voice out of the recording, then follows its pitch to make the practice map. Studio separation uses a larger, more careful voice separator for the first step and a larger pitch tracker for the second. A cleaner voice and a steadier pitch give more notes with the right key and a more useful set of flags.

## How to turn it on

Tick **Studio separation (most accurate)** before you analyse a song. It needs WebGPU, which recent Safari, Chrome and Edge have. Without WebGPU the switch does nothing useful: Song Lab uses the standard separator and says why in one line under the key and tempo.

## What it downloads

About 163 MB (the panel rounds this to about 165 MB), once: the separator model (about 89 MB), the pitch model (about 44 MB) and the files that run them (about 30 MB). Each file is checked against a fingerprint (SHA-256) once it has arrived, then kept on your device so it works offline afterwards. Nothing is downloaded until you turn the switch on and analyse a song, and it is not part of the app's install.

## How long it takes

The separation itself is quick on a GPU: about 0.4 seconds for every 6 seconds of song (under a minute of separation for a 10-minute song) in our test on a Mac with Chrome. The first run adds the download, and the pitch pass adds more. Expect a few minutes per song, longer on an older device. It is best on a recent computer. It has not been tested on an iPad.

## If it cannot run

The whole song then uses the standard separator, and one line says why (for example "Studio needs WebGPU; used the standard separator."). Your song is still analysed.

- If the GPU resets, stops answering or returns bad output while the voice is being separated, the whole song goes to the standard separator, never half and half.
- If the larger pitch tracker (CREPE full) fails, for any reason including a GPU reset, a hang or bad output during the pitch pass, you keep the Studio voice and the smaller pitch tracker (CREPE tiny) follows it, with a note.
- If a Studio run is killed (for example the tab runs out of memory), the next analysis sees it (with cloud transcription on, once the cloud attempt has failed), turns Studio off and says: "Studio stopped on this device last time, so it was turned off. You can turn it on again in Song Lab." Tick the switch again to retry.

Memory matters on long songs. For a 10-minute stereo song in Chrome on a computer, Studio peaked at about 2.7–2.9 GB, against about 1.6 GB with it off. We have not measured an iPad. Very long songs may be more than a tablet allows; the switch then turns itself off as described above.

## How much better

Measured on 50 short test excerpts against a clean vocal recording of each, with the app's own pipeline. The percentages are of the notes that fall where the singer sings (the notes Song Lab found that overlap a note in the clean recording), except "Wrong notes that Song Lab flagged", which is of the wrong notes among them. Notes with no overlapping reference note are not scored.

| | Standard | Studio |
|---|---|---|
| Notes with the right key | 68.6% | 82.7% |
| Notes flagged for review | 18.2% | 19.6% |
| Wrong notes that Song Lab flagged | 28.9% | 47.4% |
| Wrong notes that were not flagged | 22.3% of scored notes | 9.1% of scored notes |

In plain words: about 1 in 11 of those notes is wrong and not flagged with Studio, down from more than 1 in 5 with the standard separator. Studio does not flag many more notes; it flags the right ones.

These are test excerpts from many styles of music, scored against an automatic reference, so treat the figures as a guide. On four commercial songs (Telugu and Hindi film music) there is no reference, so we cannot give an accuracy figure; there Studio flagged 11.7% of voice notes in total against 12.8% for the standard separator. The method, the caveats and an earlier estimate are in [evidence/studio-separation.md](evidence/studio-separation.md). It has not been tested on a physical iPad.

## Flagged notes still need your ear

A flag means "check this one". To settle it, press **Review notes**, compare **Hear original here** with **Hear piano**, pick the key, then press **Confirm notes**. If you have set up Ask AI, its **Ask AI** button can give a second opinion; you still decide.

## Technical note

- Studio runs on WebGPU only. The chain is: WebGPU Studio, then the standard separator (Spleeter), then the basic detector. There is no CPU or WebAssembly engine for Studio. Any WebGPU problem (no WebGPU, no adapter, a buffer limit below the 231 MB the attention scores need, a session that will not start, a lost device, a run that does not answer, NaN or silent output) sends the whole song to the standard separator with one line in `summary.studioNote`. A failure during the CREPE full pitch pass is different: the Studio voice is kept and pitch falls back to CREPE tiny (see the CREPE full line below).
- The separator is Demucs v4 (`htdemucs_ft`, vocals specialist) exported to ONNX with fp16-stored weights, without its STFT and iSTFT. `src/learn/studioSeparate.ts` does the STFT, segmenting (7.8 s segments every 257,985 samples, triangular blend) and iSTFT in TypeScript, and runs the model with ONNX Runtime Web in the analysis worker. It sees both channels of the file at 44.1 kHz (a mono file passes one array twice, nothing is copied), normalised as Demucs does, and the two vocal channels are averaged to the mono the rest of Song Lab uses.
- ONNX Runtime is given the adapter (`ort.env.webgpu.adapter`; 1.31.1 ignores `env.webgpu.device`) after its limits are checked, and the device it creates is read back. Every `run()` races the device's `lost` promise and a watchdog (10 times the first segment's time, at least 60 s; the first segment 120 s). On a loss or a timeout the session is abandoned, not awaited.
- CREPE full (`models/crepe-full-1`, 44.5 MB) runs on the same runtime, after the Demucs session is released. It replaces the tfjs CREPE tiny for the pitch track through the same gating, Viterbi decode and batching (`trackPitchWith`). If it fails, CREPE tiny takes over with a note and the Studio vocals are kept. `summary.pitchModel` is `crepe-full` or `crepe-tiny`.
- Every file is checked by SHA-256: the Demucs model per part and in total, CREPE full, and the three runtime files against a manifest the build generates. A bad file is deleted from every cache and fetched once more past the HTTP cache; if it fails again, the whole pack (manifest included) is deleted and Studio stops with that reason. For CREPE full, a bad or missing file does not stop Studio: it carries on with CREPE tiny and a note. The pack is 162,970,401 bytes in total (88,544,087 Demucs, 44,486,359 CREPE full, 29,939,955 runtime).
- ONNX Runtime Web is not in the app bundle or the offline-shell precache, and neither are the models (`scripts/check-pwa.mjs` checks this). The build copies `ort.min.mjs`, `ort-wasm-simd-threaded.jsep.mjs` and the matching runtime binary from `node_modules/onnxruntime-web/dist` to `models/demucs-vocals-1/runtime-1.31.1/` with its MIT licence and a hash manifest (the dev server serves them from there too); the service worker caches them on first use. The directory name is the pinned version, and a unit test checks it against the installed package.
- The result's `summary.separation` is `studio-webgpu` or `standard`; `summary.studioNote` holds the one-line reason shown under the key and tempo pills.
- Crash guard: a Studio run first takes an exclusive Web Lock named `piano61.studio.run.<id>` (`id` is random per run), then writes the marker `piano61.studio.run.v2.<id>` (`{ id, startedAt }`) to localStorage, before the second copy of the file and the wide decode (the memory-hungry steps). The browser releases a crashed or closed tab's locks, so no clock is needed: the next run lists the `piano61.studio.run.v2.` markers and asks `navigator.locks.query()` which locks are held. A marker whose lock is held is a run still going, in this tab or another, and is left alone (this run still writes its own marker). A marker whose lock is not held, one that cannot be read, or a leftover `piano61.studio.run.v1` key counts as a crash: the next run removes it, turns Studio off in the saved settings, says so in the note and uses the standard separator. Without `navigator.locks` (every WebGPU browser has it), or when `query()` fails (the reason goes into the note), any marker counts as a crash. A normal finish, a failure, a skip and `pagehide` remove this run's marker and release its lock, never another run's. The Song Lab switch shows the saved setting again when an analysis ends.
- With cloud transcription configured, Studio prep (the marker, the second copy, the wide decode) is deferred until the cloud attempt has failed: a cloud result needs none of it.
- Flags: Studio voice notes are flagged when the tracked pitch sits more than 0.35 semitone from the note (median), or when more than half the note's voiced frames are over 0.5 semitone off (`arrange.ts`). Other notes keep the confidence rule. A Studio note without that evidence falls back to the confidence rule.
- `?studioGpu=off` in the page address pretends the browser has no WebGPU (a test hook for the fallback).
