# Piano61

[**Play Piano61**](https://vskrch.github.io/Piano/) · [New to piano? Start here](#new-to-piano-start-with-sticky-notes) · [Your first song with Song Lab](#your-first-song-with-song-lab) · [User guide](docs/user-guide.md) · [Quality contract](CONSTRAINTS.md)

[![ci](https://github.com/vskrch/Piano/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/vskrch/Piano/actions/workflows/ci.yml)
[![pages](https://github.com/vskrch/Piano/actions/workflows/pages.yml/badge.svg?branch=pages)](https://github.com/vskrch/Piano/actions/workflows/pages.yml)

![Piano61 practice screen](docs/media/piano61-desktop.png)

Piano61 is an offline-first, 61-key sampled grand piano for the browser. It ships with a guided first-run lesson, 18 progressive Learn Steps, recording, MIDI input, effects, and a Song Lab that turns a local recording into a practice map with keys, tempo, chords, and a coach plan. Install it from the browser and it opens full-screen like an app.

No account, no app backend, and no app store. Audio, takes, and progress stay in this browser.

## What you get

- **Play** — 61 keys from C2 to C7, multi-touch and glissando, position-based velocity, sustain with latch, panic, transpose, A4 tuning, split/dual modes, reverb and tone controls.
- **Learn** — a four-step first-run tour (Middle C, finger numbers, the Listen / Wait / Play-in-time loop), then 18 lessons with right/left/both hands, 25–150% speed, act loops, stars, and local progress.
- **Song Lab** — upload an audio or video file up to 100 MB, or try the built-in Sample Song. On-device models separate the vocals (Spleeter), follow the sung melody (CREPE), and find the instruments' notes (Basic Pitch); Piano61 adds key, tempo, chords, detected-note pills, Easy / Medium / Full arrangements, finger cues, a coach plan, review flags, and MIDI export.
- **Sticky notes** — any lesson or song written the way you would jot it on a sticky note, over a lettered 61-key map. **Teach me** takes a complete beginner through it one line at a time.
- **Play on my piano** — the app listens to your real keyboard through the microphone (on this device only, off until you turn it on) and moves on when you play the right key.
- **Capture** — record takes, play them back, and export MIDI or WAV. Takes and practice state survive reloads.
- **Install** — a real PWA: manifest, maskable icons, offline shell, and a service worker scoped to the deployment path. The app is usable immediately at [vskrch.github.io/Piano](https://vskrch.github.io/Piano/).

## Simple first, everything one tap away

Piano61 opens with only what a first lesson needs: the next key, the three practice steps, **Hear Demo** and **Sticky notes**.

| You want | Where it is |
|---|---|
| Hands, speed, loops, acts, key steps, Stand view, Play on my piano | **More options** in Learn Steps or Song Lab |
| The lesson list | **Lessons** |
| YouTube links, Studio separation, cloud transcription | **More ways to add a song** |
| Every settings group side by side | **Settings → Show all** |

The choice is remembered on this device. **Fewer options** / **Simple view** goes back.

## First-time quick start

1. **Open the app:** visit [**vskrch.github.io/Piano**](https://vskrch.github.io/Piano/) (or `http://127.0.0.1:5173` when running locally).
2. **Walk through the 4-step tour (optional):** on your first visit, a welcome tour introduces **Middle C (C4)**, **finger numbers 1–5**, and the **Listen → Wait → Play in time** loop.
   - Click **Show me the basics** → **Next** to step through, and use **Hear Middle C** / **Hear C–D–E–F–G** / **Hear the five-finger scale** to test sound.
   - Click **Start Step 1: Meet Middle C** to jump straight into Lesson 1, or **Skip to free play** (or **Close** / `Esc`) to open the full keyboard. You can reopen the tour anytime from **Help** in the top bar.
3. **Unlock audio:** browsers block sound until your first gesture. Click **Start** in the header (or **Turn on sound** in the banner, or tap any piano key).
4. **Wait for `Ready`:** the status indicator moves from `Locked` → `Preparing X%` → `Ready`. Attack samples load first so you can start playing quickly while release tails finish loading in the background. Do not play while it says `Preparing`.

---

## New to piano? Start with Sticky notes

You do not need to read music. Put your phone, tablet or laptop on the music stand and follow the letters.

![Sticky notes: the tune in letters on a yellow note with a black-key mark, octave dots and a times-two repeat, above a keyboard with a letter on every key](docs/media/piano61-sticky-notes.png)

1. **Open a tune.** In **Song Lab**, tap **MP3 to sticky notes** and choose a song you have permission to use. Or open any lesson in **Learn Steps** and tap **Sticky notes**.
2. **Tap Turn on sound** if the app asks.
3. **Tap Teach me.** For each line of the tune:
   - **Listen** — the app plays the line.
   - **Follow the light** — press the green key; the app waits for you.
   - **On your own** — the same line without the green key. It lights up again after a wrong note, or after 6 seconds.
4. **Tell the app what you play.** Tap **Listen to my piano** to use the microphone, connect a MIDI keyboard, or tap **I played it** after each note.

![Teach me: line 1 of the tune in large letters, the green key to press, and which finger to use](docs/media/piano61-teach-me.png)

**Like just one part of the song?** Song Lab splits every song into parts. Tap a part and then **Sticky notes for this part**, or pick it from the list at the top of the sheet, where each part shows its start time and first notes. Everything, including **Teach me**, then covers only that part.

**From YouTube:** on the public site, upload a copy you have permission to use. When you run the app locally, paste the link, tap **Transcribe from link**, then **Sticky notes**.

| On the note | It means |
|---|---|
| `C D E` | White keys, with the same letters as on the keyboard map |
| `^` above a letter | A black key. The app says which side of the white key it is on |
| Dot above / dot below | The same letter one octave higher / lower |
| A gap | A small pause: the end of a group |
| `..` | Hold the note |
| `×2` | Play that group or line again |

Prefer another way? Choose **Big line** or **All lines**, and under **More** choose ♯/♭, **Do Re Mi** or **Sa Re Ga**, finger numbers, speed, or **Tune / Tune + bass / All notes**. Song Lab's notes are estimates, so a mixed recording will have some wrong ones: fix them with **Review notes**. Full details and the research behind the lesson are in [Play along on your own keyboard](docs/play-along.md#sticky-notes).

---

## Your first song with Song Lab

Everything below assumes **a piano or keyboard within arm's reach.** Song Lab turns any local audio or video file into a fingered, step-by-step lesson you practise *on* your instrument.

```mermaid
flowchart LR
  File["MP3 / M4A / WAV / Video (or Try Sample Song)"] --> AI["On-Device AI (Spleeter · CREPE · Basic Pitch)"]
  AI --> Map["Key · Estimated Sa · BPM · Chords · Tones · Acts · Steps"]
  Map --> Arr["Easy / Medium / Full Arrangement + Finger Cues"]
  Arr --> Rig{"Your Keyboard"}
  Rig -->|"USB / MIDI connected"| Live["2 Wait for me & 3 Play in time score your real keys"]
  Rig -->|"Acoustic / no MIDI cable"| Side["Play on my piano (microphone), or 1 Listen + Loop at 50–100%"]
  Live --> Fix["Review notes: Hear original vs Hear piano · Fix & Confirm"]
  Side --> Fix
  Fix --> Midi["Export practice MIDI (.mid)"]
```

### What to have ready (2-minute checklist)

| Have this ready | Why |
|---|---|
| **A piano or keyboard** next to your computer, tablet or phone | **USB / MIDI keyboard:** connects straight into Piano61 so **2 Wait for me** and **3 Play in time** score your real keys. **Acoustic piano / no MIDI cable:** place your device on the music stand and turn on **Play on my piano**, so the app hears each key through the microphone, or follow the **Note Highway** and **Play Keys** audio. |
| **An audio file on this device** — `MP3`, `M4A`, `WAV`, `AAC`, `OGG`, `FLAC`, or a video (`MP4`, `MOV`) — up to **100 MB** and **10 minutes** | This is the song Song Lab turns into tones, chords, and steps. Use a recording you have permission to practise with; clear solo vocals or simple arrangements transcribe cleanest. |
| **Headphones** (optional) | Helpful on an acoustic piano so the app's playback doesn't clash with your strings. |
| **Internet, first visit only** | The first analysis downloads and caches ~22 MB of on-device AI models once. After that, Song Lab works offline. |

No file at hand? **Try Sample Song** runs the entire pipeline on a built-in demo melody — a great way to learn the flow before using your own music.

### Part A · Set up the app & your keyboard (about 5 minutes)

1. **Open** [vskrch.github.io/Piano](https://vskrch.github.io/Piano/) (or `http://127.0.0.1:5173` locally). The first visit starts a 4-step tour.
2. **Take the tour** — click **Show me the basics**, then **Next**. It covers what every lesson assumes:
   - **Find Middle C (C4)** — the white key just left of the two black keys near the middle of your keyboard (marked with a gold dot on screen). Find it on *your* piano now.
   - **Finger numbers 1–5** — thumb is `1`, little finger is `5`. Every Song Lab step labels notes with hand and finger (for example `C4 · RH 1`).
   - **The practice loop** — **1 Listen → 2 Wait for me → 3 Play in time**. Click **Hear Middle C** / **Hear C–D–E–F–G** to confirm sound works. Reopen the tour anytime from **Help**.

   ![Piano61 first-run tour: the Find Middle C step highlights C4 on a mini keyboard, with Hear Middle C and Hear C–D–E–F–G buttons and Back / Next controls](docs/media/piano61-first-run.png)
3. **Close the tour** (**Skip to free play**, or **Close** / `Esc`), click **Start** in the header (or **Turn on sound** / any key), and wait for **`Ready`** in the status bar before playing.
4. **Connect or align your physical keyboard:**
   - **If you have a USB / Bluetooth MIDI keyboard:** plug it in, click **Settings** in the header, scroll to **MIDI, Storage & Diagnostics**, and click **MIDI off** (it switches to **MIDI on** once granted). Press **Middle C (C4)** on your keyboard and verify it lights up on screen. Notes (`C2–C7`) and sustain pedal (`CC 64`) now drive **Wait for me** and **Play in time**.
   - **If you are on an acoustic piano or have no MIDI cable:** put your laptop/tablet on the music stand, use **Prev** / **Next** (or drag the minimap) to align the screen range to your keys, and optionally switch **Settings → Keyboard & Labels** (`Key view`, `Key labels` such as `C4`, `Do Re Mi`, or `Sa Re Ga`).
   - Click **Hide settings** when done.

   ![Piano61 Settings drawer showing Keyboard & Labels, Metronome & Export, and the MIDI button under MIDI, Storage & Diagnostics](docs/media/piano61-settings-midi.png)

### Part B · Turn your MP3 or WAV into playable tones & steps

**Step 1 — Open Song Lab.** Click the **Song Lab** tab in the header to open the upload panel:

![Piano61 Song Lab upload panel: an Upload MP3 / Audio dropzone, the three-step primer Add a song / Read the map / Practise, a YouTube watch-along field and a Try Sample Song button](docs/media/piano61-songlab-empty.png)

**Step 2 — Give it your file.** Drag your MP3/M4A/WAV/video onto the dropzone, or click **Upload MP3 / Audio** and pick the file from disk (or click **Try Sample Song**).

- *(Optional)* **YouTube link:** paste a URL and click **Add video reference** → **Watch here** to keep the video beside your practice map. When running the app locally (`npm run dev` or `npm run preview`), **Transcribe from link** fetches the video's audio on this machine through the local helper and the on-device AI transcribes it. With **Cloud transcription** configured, **Transcribe from link** asks your service instead. Otherwise upload a local audio copy you have permission to use.

**Step 3 — Let the AI generate the tones and steps.** Piano61 decodes and analyses the recording on your device — nothing leaves your browser unless you opt into Cloud transcription. On the first song, it downloads ~**22 MB** of models once (Spleeter separates the vocals, CREPE tracks the sung pitch, Basic Pitch detects instrument notes), then progress steps through `load` → `voice` → `melody` → `notes` until the green **Transcribed with on-device AI.** banner appears. Click **Cancel analysis** anytime to abort. If vocal models cannot load (e.g. offline before first download), Song Lab transcribes the instruments instead and notifies you.

**Step 4 — Read your generated tones, chords & acts.** The summary strip shows everything the AI extracted:

![Piano61 Song Lab results: Transcribed with on-device AI banner, Original audio player, summary pills (Key: C Major, Est. BPM, melody source, tones, acts, chords, notes), Coach's plan, Easy / Medium / Full arrangement selector, Export practice MIDI, and the practice bar with Wait-for-me controls above the note highway and highlighted keys with a RH 1 finger badge](docs/media/piano61-songlab-map.png)

| Pill | What it tells you |
|---|---|
| `Key: C Major` | The song's detected key — where the melody sits on your keyboard |
| `Estimated Sa: F` *(when shown)* | For Sargam practice: the tonic note **Sa Re Ga** key labels align to |
| `Est. 143 BPM` | Estimated tempo, which shapes the **Coach's plan** |
| `Melody from the vocals` / `lead line` / `top notes` | Which layer the melody came from: separated voice, lead instrument, or highest notes |
| `Song tuned 12¢ flat` *(when shown)* | Recording offset from A440; Song Lab playback and live keys temporarily match this tuning |
| `7 tones`, `1 Acts`, `Chords:`, `Notes:` | Detected note count, practice acts, chords, and the most frequent melody notes |
| `Coach's plan` | Recommended starting drill (e.g. *"Start at 50%, loop one act, then join the full song."*) |

**Step 5 — Pick an arrangement** from the segmented selector:

| Arrangement | Pick it when… |
|---|---|
| **Easy · Melody** | You want just the tune for one hand — best starting point |
| **Medium · Melody + Bass** | You are ready to add left-hand bass notes on chord changes |
| **Full · All notes** | You want every detected note (original octaves preserved; out-of-range cues shift octaves to fit 61 keys) |
| **Original octave** *(when offered)* | The singer's register differs from Easy and you want the exact octave |
| **Expressive melody** *(when offered)* | You want finer vocal pitch motion — closer to the singing, faster to play |

**Step 6 — Follow the steps at your piano or keyboard:**

1. **Click `1 Listen` → `Play Keys`.** Watch the falling bars in the **Note Highway** land on the highlighted keys and listen to the generated piano arrangement. (Click **Original** anytime to hear your uploaded audio; starting one automatically pauses the other.)
2. **Switch to `2 Wait for me`.** The step banner (`Step 1 · C4 · RH 1`) and falling bar pause at each note or chord until played:
   - **On a USB / MIDI keyboard (or QWERTY / touch screen):** press the highlighted key(s) on your instrument — a wrong note shows a direction cue (`up`/`down`), and a chord waits until all highlighted keys are pressed.
   - **On an acoustic piano (no MIDI cable):** turn on **Play on my piano** and allow the microphone, so your real keys move the lesson on. Without the microphone, stay in **1 Listen → Play Keys** at **50%** with **Loop** on so the highway moves continuously while you play along on your acoustic keys, or tap the highlighted on-screen key to advance **Wait for me** one step at a time.
3. **Choose your hand:** **Right** (you play melody; Piano61 plays left hand), **Left** (reverse), or **Both** (you play everything).
4. **Slow down & loop one phrase:** start at **50%**, click an **Act** chip (for example `Act 1 · Part A · Moderate`) to isolate one section, and turn on **Loop** until you play it three times cleanly. Click any step pill in the timeline below the acts to jump directly to a specific beat.
5. **Test yourself with `3 Play in time` → `Count in & play`:** after 4 metronome clicks, play along on the beat (with MIDI, QWERTY, or touch) to earn an accuracy percentage and **1–3 stars** (saved locally).

**Step 7 — Fix any flagged notes.** The review bar shows `Estimated notes · N flagged for review`; steps badged **Check** have lower pitch confidence (fast ornaments, breathy vocals, detector disagreement, or wide leaps). Unflagged notes can still be off, so spot-check by ear:

1. Click **Review notes** (or **Next flagged step** to jump straight to the next flagged note). **2 Wait for me** pauses while the editor is open.
2. Click **Hear original here** to listen to that exact timestamp in your recording, then click **Hear piano** to compare what Song Lab picked.
3. If they disagree, change the **Note** pitch dropdown (`A0–C8`) or choose **Remove**, then click **Confirm notes** (or **Remove step** if all notes were removed). Click **Undo last edit** to revert the last change.

![Piano61 Song Lab note review open: Step 1 at 0.05 s with Hear original here, Note 1 dropdown set to C4, Hear piano, and Confirm notes buttons above the Note Highway and highlighted C4 key](docs/media/piano61-songlab-review.png)

**Step 8 — Export.** Click **Export practice MIDI** to download a `.mid` file of the current arrangement, including your edits. Note edits apply in memory for the active song, so export before reloading the page or loading another song.

### After your first song

- **Learn Steps** has 18 guided lessons that teach the technique your songs now demand — start at **Step 1 · Meet Middle C** if the tour felt fast.
- **Install** Piano61 from the browser (see below) so it opens full-screen like an app and works offline, including Song Lab after the first analysis.

---

## How to use every feature

### 1. Play mode (free play, MIDI, effects & recording)

Switch to the **Play** tab in the header to play freely across 61 keys (**C2–C7**).

- **Touch & mouse:** tap or click keys; multi-touch and drag-across glissandos work out of the box. By default (**Settings → Sound & Touch → Loudness from where you tap**), tapping closer to the bottom edge of a key plays louder. Switch to **Fixed loudness** (`Fixed velocity` 1–127) or adjust the touch curve (**Soft / Medium / Hard / Fixed**) if you prefer uniform volume.
- **Computer keyboard (QWERTY):**
  - **White keys (`C`–`C`):** `A` `S` `D` `F` `G` `H` `J` `K`
  - **Black keys (`C#` `D#` `F#` `G#` `A#`):** `W` `E` `T` `Y` `U`
  - **Shift visible octave:** `Z` (down) / `X` (up), or use **Prev** / **Next** or drag the minimap strip above the keys.
  - **Sustain pedal:** hold `Space`.
  - **Panic (stop all sound):** press `Esc` or click **Panic** in the header.
- **Hardware MIDI keyboard:** open **Settings → MIDI, Storage & Diagnostics** and click the MIDI button (`MIDI`) to grant browser MIDI access. Notes (`C2–C7`, MIDI `36–96`) and sustain pedal (`CC 64`) route straight to the piano engine.
- **Play rail controls (below the header):**
  - **Sustain:** momentary sustain pedal (enable **Sustain latch** in **Settings** to toggle on/off with a tap).
  - **Metro:** audio-clock metronome. Configure **BPM** (`11–280`), **Tap** tempo, **Meter**, **Sub**divisions, **Count**-in bars (`0–4`), and **Metro level** in **Settings → Metronome & Export**.
  - **Record / Stop rec → Play / Pause / Stop:** record your playing directly to browser storage (IndexedDB). Open **Settings → Metronome & Export** to select saved takes, **Export MIDI** (`.mid`), **Export WAV** (`.wav`), **Backup** all takes to JSON, **Restore** a backup, or **Delete take**.
  - **Perform** & **Fullscreen:** **Perform** hides panels and settings for distraction-free playing (keeping **Exit perform**, **Sustain**, and **Panic**).
- **Sound, Effects & Keyboard layout (`Settings`):**
  - **Sound & Touch:** search/choose presets, mark **Fav**, adjust **Transpose** (`±12` semitones) and **A4** tuning (`427.0–453.0 Hz` in `0.2 Hz` steps), or click **Grand piano reset** to return to `Development sound • Salamander Grand` (`Transpose 0`, `A4 440`).
  - **Room & Effects:** choose **Reverb** (`Off`, `Room`, `Concert Hall`, `Plate` + depth), **Chorus** (`Off`, `Chorus 1`, `Chorus 2` + depth), **EQ** (`Concert Piano`, `Flat`, `Bright`, `Warm`, `Bass`), or toggle **Dry (no effects)**.
  - **Keyboard & Labels:** pick **Key view** (`Overview (61 keys)`, `1` / `2` / `3` octaves, or `Dual row`), **Key height**, **Theme** (`Studio Dark`, `Ivory Light`, `System`), **Key labels** (`C4`, `Sharps`, `Flats`, `Do Re Mi`, `Sa Re Ga`, `Off`), plus **Dual** (layered voice) and **Split** (left/right split point with per-part volume and octave).

### 2. Learn Steps (18 guided lessons)

1. Click **Learn Steps** in the header. On smaller screens, tap **Lessons** to open the lesson drawer.
2. Pick any lesson from **Step 1 · Meet Middle C** through **Step 18 · Sa Re Ga Ma** (organized into progressive units), or a song from **Telugu & Carnatic Songs**: Vara Veena, Lambodara and Rara Venu Gopabala, with Sa on C.
3. Follow the **3-step practice loop**:
   - **1 Listen:** click **Hear Demo** to hear the phrase and watch the **Note Highway** falling bars and highlighted keys.
   - **2 Wait for me:** the highway pauses at each note or chord and shows the key and finger number (`RH 1–5` / `LH 1–5`). Press the highlighted key(s) to advance; a wrong note shows a direction cue.
   - **3 Play in time:** click **Count in & play** for 4 metronome clicks, then play along on the beat to get an accuracy percentage and **1–3 stars** (saved locally).
4. **Customize your drill:**
   - Choose **Right**, **Left**, or **Both** hands — when practising one hand, Piano61 automatically plays the other hand.
   - Set speed to **50%**, **75%**, or **100%**, or use **−** / **+** for any speed from 25% to 150%.
   - Tap **Sticky notes** or **Stand view** for a full-screen sheet to read at your keyboard.
   - Click any **Act** chip to isolate a phrase and enable **Loop**, or click any numbered step pill in the timeline to jump directly to that bar/note.
   - For Indian classical or Sargam practice, set **Settings → Key labels → Sa Re Ga (Sa = key note)** so labels align with the lesson key.
5. Complete all acts in a lesson and click **Next lesson** to advance.

### 3. Song Lab (turn any song into a piano practice map)

> New to Song Lab? Follow [Your first song with Song Lab](#your-first-song-with-song-lab) for a guided walkthrough with screenshots.

Click **Song Lab** in the header to turn a local recording (or the built-in demo) into a playable, fingered arrangement.

1. **Choose a song source:**
   - **Upload a local file:** drag and drop a file onto the dropzone or click **Upload MP3 / Audio** (`MP3`, `M4A`, `WAV`, `AAC`, `OGG`, `FLAC`, `MP4`, `MOV`; up to **100 MB** and **10 minutes**).
   - **Try the built-in demo:** click **Try Sample Song** to run a 12-step melody through the full AI pipeline with no file upload needed.
   - *(Optional)* **YouTube link:** paste a YouTube URL and click **Add video reference** → **Watch here** for a watch-along reference. In the local app (`npm run dev` or `npm run preview`), **Transcribe from link** fetches the audio through the local helper and runs the on-device AI; with **Cloud transcription** configured, it asks your service instead. Otherwise upload a local audio copy you have the right to use to generate keys.
2. **Wait for analysis:**
   - On the first song, Piano61 downloads and caches ~**22 MB** of on-device TF.js WASM models (**Spleeter** vocal separation, **CREPE** vocal pitch, **Basic Pitch** instrument notes). Subsequent runs work offline.
   - Progress steps through `load` → `voice` → `melody` → `notes` (click **Cancel analysis** anytime to abort).
   - *Fallbacks:* if vocal models cannot load (for example, while offline before first download), Song Lab transcribes the instruments via Basic Pitch and notifies you. If WebAssembly AI fails, it falls back to basic DSP detection and prompts you to reload for full accuracy.
3. **Read the song map & listen to the original:**
   - Review the summary pills: **Key**, **Estimated Sa** (shown when drone and vocal evidence agree), **Est. BPM**, **Melody source** (`Melody from the vocals`, `lead line`, `top notes`, or `cloud service`), **Chords**, top detected **Notes**, **Acts**, and the **Coach's plan**.
   - If the recording is tuned `≥ 10 cents` away from A440, a **Song tuned X¢ sharp/flat** pill appears and live Song Lab keys automatically match that tuning while you practise.
   - Use the **Original** audio player to hear your recording; starting **Play Keys** / coach playback automatically pauses it. Click **Hide source** / **Change song** to collapse or reopen the upload area.
4. **Pick an arrangement:**
   - **Easy · Melody** — simplified right-hand melody.
   - **Medium · Melody + Bass** — melody plus left-hand bass notes on chord changes.
   - **Full · All notes** — every detected note (keeps original octaves in playback and MIDI export; out-of-range cues shift octaves so they remain playable on 61 keys).
   - **Original octave** *(appears when the detected vocal octave differs from Easy)* and **Expressive melody** *(appears when finer vocal pitch detail is available)*.
5. **Practise & review flagged notes:**
   - Practise using the same **1 Listen / 2 Wait for me / 3 Play in time**, **Right / Left / Both**, **50% / 75% / 100%**, **Act** filters, and **Loop** controls as Learn Steps.
   - Steps badged **Check** have lower pitch confidence (rapid ornaments, breathy singing, detector disagreement, or wide leaps); unflagged notes can still be wrong, so trust your ear.
   - Click **Next flagged step** or **Review notes** to inspect and fix notes (Wait mode pauses while reviewing):
     1. Click **Hear original here** to audition that exact timestamp in your recording.
     2. Adjust any note's pitch dropdown (`A0–C8`) or choose **Remove**, then click **Hear piano** to check the chord/note.
     3. Click **Confirm notes** (or **Remove step** if all notes were removed). Click **Undo last edit** to revert the previous change.
6. **Export your practice map:**
   - Note edits apply to the current arrangement in memory until you reload or replace the song. Click **Export practice MIDI** to download a `.mid` file with your edits.
7. **Optional cloud transcription:**
   - Song Lab runs on-device by default. To use your own backend, expand **Cloud transcription (optional)**, tick **Use a cloud transcription service**, enter an `https` endpoint (`http` is allowed on `localhost`) plus an optional bearer token, and confirm the upload consent checkbox.
   - Piano61 sends a mono 16-bit `22.05 kHz` WAV (`POST`, `content-type: audio/wav`, `x-piano61-schema: 1`) matching the [JSON contract](docs/user-guide.md#optional-cloud-transcription), then builds chords, acts, fingering, and review flags locally. If the service fails, times out (`120 s`), or returns invalid data, Piano61 automatically falls back to the on-device AI models.

## Install & offline use

Open [**vskrch.github.io/Piano**](https://vskrch.github.io/Piano/) over HTTPS to install Piano61 as a standalone app:

- **iPhone / iPad (Safari):** Share → **Add to Home Screen** (turn off the Ring/Silent switch if you hear no sound).
- **Android (Chrome):** menu → **Install app** or **Add to Home screen**.
- **Desktop (Chrome / Edge):** install icon in the address bar, or browser menu → **Install Piano61**.

Once the service worker installs and the piano pack finishes loading (`Ready`), the keyboard reloads offline from Cache Storage. Analyzing one song in Song Lab also caches the AI models (~22 MB) for offline transcription. Browsers may evict site data when storage is low; check **Settings → MIDI, Storage & Diagnostics** for cached pack size and **Update** status.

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

Verified on 2026-12-26 for the Sticky notes release: **876/876** unit tests, **57** browser tests, **1/1** Pages PWA check, the audio quality check, **95.30%** project coverage (**95.7%** changed lines), **89.3 kB** JS and **2.44 kB** CSS (Brotli), LCP **272 ms**, CLS **0**, and **0** axe findings, including Sticky notes and Teach me. On the shared two-core test machine, the Play-mode key-handler timing test went over its 5 ms limit in about 1 run in 30, before and after this release, and the Song Lab benchmark missed its speed limit (0.575 s per second of audio, limit 0.5). The floor and thresholds live in [CONSTRAINTS.md](CONSTRAINTS.md).

## Architecture

```mermaid
flowchart TB
  subgraph UI["UI & Input (React shell · src/ui/, src/input/, src/clock/)"]
    Shell["App.tsx · FirstRun · LearnPanel · NoteHighway · SongLabPanel · StandView · StickyView"]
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
src/listen/     microphone note detection for Play on my piano; no React
src/ui/         React shell, keyboard, note highway, first-run tour, Song Lab, Stand view, Sticky notes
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
- [Play along on your own keyboard](docs/play-along.md) — Sticky notes, Teach me, Stand view, follow-the-music, A–B loops, any speed, key names
- [Practice studio evidence](docs/evidence/practice-studio.md) — measured audio, Song Lab, layout, and release evidence
- [Handoff](docs/handoff.md) — runnable commands and blocked external gates
- [Specs](SPECS/) and [MASTER_PROMPT.md](MASTER_PROMPT.md) — product contract
