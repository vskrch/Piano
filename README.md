# Piano61

[**Play Piano61**](https://vskrch.github.io/Piano/) · [User guide](docs/user-guide.md) · [Quality contract](CONSTRAINTS.md)

[![ci](https://github.com/vskrch/Piano/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/vskrch/Piano/actions/workflows/ci.yml)
[![pages](https://github.com/vskrch/Piano/actions/workflows/pages.yml/badge.svg?branch=pages)](https://github.com/vskrch/Piano/actions/workflows/pages.yml)

![Piano61 practice screen](docs/media/piano61-desktop.png)

Piano61 is an offline-first, 61-key sampled grand piano for the browser. It ships with a guided first-run lesson, 18 progressive Learn Steps, recording, MIDI input, effects, and a Song Lab that turns a local recording into a practice map with keys, tempo, chords, and a coach plan. Install it from the browser and it opens full-screen like an app.

No account, no app backend, and no app store. Audio, takes, and progress stay in this browser.

## What you get

- **Play** — 61 keys from C2 to C7, multi-touch and glissando, position-based velocity, sustain with latch, panic, transpose, A4 tuning, split/dual modes, reverb and tone controls.
- **Learn** — a four-step first-run tour (Middle C, finger numbers, the Listen / Wait / Play-in-time loop), then 18 lessons with right/left/both hands, 50–100% speed, act loops, stars, and local progress.
- **Song Lab** — upload an audio or video file up to 100 MB, or try the built-in Sample Song. On-device models separate the vocals (Spleeter), follow the sung melody (CREPE), and find the instruments' notes (Basic Pitch); Piano61 adds key, tempo, chords, detected-note pills, Easy / Medium / Full arrangements, finger cues, a coach plan, review flags, and MIDI export.
- **Capture** — record takes, play them back, and export MIDI or WAV. Takes and practice state survive reloads.
- **Install** — a real PWA: manifest, maskable icons, offline shell, and a service worker scoped to the deployment path. The app is usable immediately at [vskrch.github.io/Piano](https://vskrch.github.io/Piano/).

## Play and install

Open [**vskrch.github.io/Piano**](https://vskrch.github.io/Piano/) and press **Start** once to unlock audio. Browsers require that first gesture.

- **iPhone / iPad (Safari):** Share → **Add to Home Screen**.
- **Android (Chrome):** menu → **Install app** or **Add to Home screen**.
- **Desktop (Chrome / Edge):** install icon in the address bar, or the browser menu → **Install Piano61**.

After the first load and the grand finishes preparing, the keyboard reloads offline from the local cache. A successful Song Lab import also caches the AI models (about 22 MB, downloaded on the first song). Browsers may evict site data; keep free storage if you rely on offline use.

## Song Lab

1. Open **Song Lab** and upload a local MP3, M4A, WAV, or video file — or choose **Try Sample Song**.
2. Wait while the models separate the vocals, follow the sung melody, and find the notes and chords. You get the key, tempo, chord symbols, detected notes, where the melody came from, and a practice plan. A song without singing keeps its top line as the melody.
3. Choose **Easy · Melody**, **Medium · Melody + Bass**, or **Full · All notes**, then follow the coach plan: slow to 50%, loop one act, use **Wait for me** for one hand, then **Play in time** for stars.
4. **Export practice MIDI** to keep working in another tool.

A YouTube link is a **watch-along reference** only. Piano61 does not download or isolate YouTube audio; upload a local audio copy you have the right to use. Song Lab processes the full recording up to 10 minutes and 100 MB.

**Optional cloud transcription:** turn it on under **Song Lab → Cloud transcription (optional)**, enter an https endpoint that speaks the [JSON contract](docs/user-guide.md#optional-cloud-transcription) and confirm you may upload the recording. Piano61 sends a mono 22.05 kHz WAV and builds chords, sections and fingering from the returned notes; if the service fails, times out or returns invalid data, the on-device models transcribe the song instead. The setting stays in this browser, and the endpoint sees your audio, so only point it at a service you trust.

## Run locally

Requires Node 20 or newer.

```bash
npm ci
npm run dev
```

Open `http://127.0.0.1:5173` and press **Start**.

Production preview:

```bash
npm run build
npm run preview
```

Open `http://127.0.0.1:4173`. For an iPad on the same Wi-Fi:

```bash
npm run ipad
```

Open `http://<LAN-IP>:4173`. Plain HTTP is enough to play; installation and offline service workers need HTTPS. The public Pages site is HTTPS.

### GitHub Pages build

The site deploys from the `pages` branch with GitHub Actions. To reproduce the project-path build locally:

```bash
PAGES_BASE=/Piano/ npm run build
PAGES_BASE=/Piano/ npm run check:pwa
PAGES_BASE=/Piano/ npm run preview
```

Open `http://127.0.0.1:4173/Piano/`. `npm run check:pages` builds and verifies the `/Piano/` shell, service-worker scope, manifest, and an offline reload in Chromium.

## Quality gates

`npm run check:full` is the release gate: types, floor guard, secrets, dependency boundaries, coverage, dependency vulnerabilities, production build, PWA validation, Core Web Vitals, and axe. Browser, audio, and Pages gates are separate because they need Chrome; the Song Lab benchmark runs in Node:

```bash
npm run check:full
PW_CHANNEL=chrome npm run test:browser
PW_CHANNEL=chrome npm run check:pages
PW_CHANNEL=chrome npm run check:audio
npm run check:songs
QUALITY_BROWSER=1 python3 tools/quality_score.py
```

Latest verified on 2026-12-13: **192/192** unit tests, **28/28** scorecard checks, **21/21** browser tests, **17/17** composite quality checks, **20/20** audio checks, **11/11** Song Lab checks plus the built-in demo, **1/1** Pages PWA check, **92.71%** project coverage (**93.8%** changed lines), **85.83 kB** JS and **2.38 kB** CSS (Brotli), LCP **108 ms**, CLS **0**, and **0** critical/serious axe violations. The floor and thresholds live in [CONSTRAINTS.md](CONSTRAINTS.md).

## Architecture

```mermaid
flowchart TB
  subgraph UI["UI & Input (React shell · src/ui/, src/input/, src/clock/)"]
    Shell["App.tsx · FirstRun · LearnPanel · NoteHighway · SongLabPanel"]
    Inputs["Pointers / Touch · QWERTY · Web MIDI (src/input/)"]
    Clock["Transport · AudioScheduler · Metronome (src/clock/)"]
  end

  subgraph Engine["Real-Time Audio & Packs (no React · src/engine/, src/packs/, contracts/)"]
    Contract["EngineEvent / AttackToken (contracts/engine.ts, src/music/pitch.ts)"]
    AudioEngine["PianoEngine: Web Audio voices, polyphony, DSP (src/engine/)"]
    PackLoader["Pack Loader & Zone Index (src/packs/)"]
  end

  subgraph Learn["Practice & Song Lab (no React · src/learn/)"]
    Coach["Course, Coach, Session & Arrangements"]
    Analyze["analyzeSong() (songAnalysis.ts)"]
    Cloud["Optional Cloud HTTPS Endpoint (cloudTranscribe.ts)"]
    Worker["Web Worker + TF.js WASM: Spleeter, CREPE, Basic Pitch"]
    BasicDSP["Basic DSP Fallback (transcribe.ts)"]
  end

  subgraph Persist["Takes, Export & Offline Storage (src/takes/, src/offline/, public/)"]
    Takes["TakeJournal · ReplayEngine · SMF MIDI & Offline WAV Export (src/takes/)"]
    Offline["IndexedDB Prefs / Takes & Storage Quota (src/offline/)"]
    SW["Service Worker & Cache Storage (public/sw.js)"]
    Assets["public/packs/ (practice-grand) & public/models/ (TF.js weights)"]
  end

  Inputs --> Shell
  Clock --> Shell
  Shell -->|"AttackToken / NoteOn & NoteOff"| Contract
  Contract --> AudioEngine
  Shell --> PackLoader
  PackLoader --> AudioEngine
  Shell --> Coach
  Shell --> Analyze
  Shell --> Takes
  Shell --> Offline

  Analyze -->|"if opted in"| Cloud
  Cloud -->|"timeout / error / invalid"| Worker
  Analyze -->|"default / local"| Worker
  Worker -->|"WASM or models unavailable"| BasicDSP
  Cloud --> Coach
  Worker --> Coach
  BasicDSP --> Coach

  Takes -->|"offline WAV render"| AudioEngine
  Takes --> Offline
  PackLoader -->|"fetch & cache-first"| SW
  Worker -->|"fetch & cache-first"| SW
  SW --> Assets
```

```text
contracts/      engine event & state contracts shared across UI and engine
src/engine/     Web Audio engine, PCM voices, DSP, offline render; no React
src/learn/      on-device transcription, course, arrangement, session logic; no React
src/packs/      manifest validation, sample loading, preset catalogue
src/input/      pointer/touch velocity, QWERTY keyboard, Web MIDI input
src/clock/      transport, audio lookahead scheduler, metronome
src/takes/      take journal, replay, SMF MIDI export, offline WAV render
src/offline/    IndexedDB prefs/takes, Cache Storage pack install, quota
src/music/      MIDI, pitch, tuning, and Sargam helpers
src/ui/         React shell, keyboard, note highway, first-run tour, Song Lab
public/packs/   attributed Salamander-derived practice grand + pipeline fixture
public/models/  Basic Pitch, Spleeter vocal and CREPE pitch models, with licences
tools/          plan tracking, quality scoring, and the dev-only model exporter
tests/          unit, browser, audio, benchmark, and Pages PWA suites
```

The compact practice pack is **40.35 MB / 199 assets**: four velocity layers at 21 sampled roots, key-tracked across all 61 keys, plus 115 release zones. The attack layer reaches Ready first; the release tails continue loading in the background, and each pack response is cached before it is reported loaded. The full S05 development pack is optional and local-only. A live note onset never fetches, decodes, reads layout, or waits on a timer.

## Rights and limits

Piano61 is an independent project, not Yamaha software. The included sound is an independent **Salamander Grand** derivative, labelled **Development sound • Salamander Grand**. It is **not Yamaha voice 001**, and it is not presented as a certified Yamaha instrument. Exact voice 001, certified effects, and physical iPad qualification remain blocked on rights, reference vectors, and hardware. See [docs/handoff.md](docs/handoff.md) and [NOTICE](NOTICE) for attribution.

Song analysis is a practice aid built on [Basic Pitch](https://github.com/spotify/basic-pitch-ts), [Spleeter](https://github.com/deezer/spleeter) and [CREPE](https://github.com/marl/crepe), not a commercial transcription service. On two full commercial songs the sung melody matched a studio-grade reference on 71% and 83% of sung frames (see [evidence](docs/evidence/practice-studio.md)); 25–30% of sung notes are flagged for review, catching 56–61% of the notes that differ from the reference (about half the flags fall on notes that were right). Unflagged notes can still be wrong, so check by ear with **Review notes**.

## Project docs

- [User guide](docs/user-guide.md) — every control and practice mode
- [Practice studio evidence](docs/evidence/practice-studio.md) — measured audio, Song Lab, layout, and release evidence
- [Handoff](docs/handoff.md) — runnable commands and blocked external gates
- [Specs](SPECS/) and [MASTER_PROMPT.md](MASTER_PROMPT.md) — product contract
