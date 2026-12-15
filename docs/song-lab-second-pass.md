# Song Lab second pass: repeats and Ask AI

Song Lab marks doubtful melody notes with a reason such as "Lead and note detectors disagree". Two optional helpers give a second opinion on those flags. Neither one clears a flag by itself: only you do, by ear. Pressing **Use E4** or **Confirm notes** on the review card is you clearing it.

The reasons a note can carry, and what each means:

| Flag | Meaning |
|---|---|
| Weak pitch evidence | The note detector was not sure of this pitch. |
| Lead and note detectors disagree | The lead-line tracker and the note detector heard different notes here. |
| Sung pitch is unclear here | The vocal pitch tracker had low confidence, or the note is very short. |
| Melody inferred from accompaniment | No clear lead was found, so the tune was guessed from the accompaniment. |
| Wide chord. Check the hand position or simplify it | A hand has more than 5 notes or a span over an octave. |
| Matches the repeated phrase. Likely right. | Set by the repeat check (below). |
| Changed to match the repeated phrase. Check by ear. | Set by the repeat check (below). |

## 1. Automatic repeat check

Songs repeat phrases. After analysis, Song Lab compares each flagged melody note with the same spot in repeats of its phrase. It runs on your device, needs no setup and costs nothing, and it runs on every arrangement level: Easy · Melody, Medium · Melody + Bass, Original octave, Expressive melody and Full · All notes.

- **How it compares.** It reads the notes around the flagged note outward on each side and stops at the first note that differs (usually a phrase boundary). A flagged neighbouring note also ends the phrase context.
- **How much evidence it needs.** At least 2 matching notes on each side, and at least 2 unflagged repeats that agree on the note, or 1 repeat with at least 5 matching notes in total. If the repeats disagree, nothing changes.
- **Confirmed.** If the repeats agree with the note already there, the flag stays but is relabelled "Matches the repeated phrase. Likely right." You still decide.
- **Corrected.** If they agree on a different note, the note is changed to match and the flag reads "Changed to match the repeated phrase. Check by ear." A correction is refused if the new note is outside the song's key or is never used elsewhere in the melody.
- **Limits.** A melody note that shares its step with a bass note is corrected too: only the melody note is replaced, and the bass note and both hands stay as they were. The correction is refused if the new note would match the bass note. A chord or other step with more than one right-hand note is never changed.
- **The count.** The line above the notes reads "Estimated notes · N flagged for review". N counts every flagged step, including the "Likely right" ones, because their flag stays. When some are "Likely right" the line ends "· M likely right".

These numbers are the current settings and may be tuned.

## 2. Ask AI (bring your own endpoint)

On a flagged step, open **Review notes**. If you have set up an AI helper, an **Ask AI** button appears. It stays disabled until you have played the original recording from the card (**Hear original here**, or the Original player). Playing the piano preview does not count, because the suggestion should come after you have heard the phrase itself.

The answer is one of:
- **AI suggests E4 · 60% sure — reason**, with a **Use E4** button. Nothing is applied until you press it.
- **AI thinks this note is right**.
- **AI thinks this is an ornament** (a slide or grace note around the main note).
- **AI can't tell**.

The AI cannot hear audio. It reads the notes around the flag, the key and the flag's reason, then judges musically. It can be confidently wrong, so its suggestion is never pre-selected and never applied for you. Pressing **Use E4** applies the note and clears the flag, because that press is you deciding; **Confirm notes** does the same. Do either only after you have listened. **Use** is offered only for a single-note step: on a step where a bass note shares the step with the melody note (two notes), the suggestion is shown but there is no **Use** button. "Heard" means any play of the Original recording, from the card or from the Original player; the app cannot tell whether you listened to this passage.

### Set it up

Open **AI helper settings** on the review card and fill in:

| Service | Base URL | Model (example) | Key |
|---|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` | an OpenAI API key |
| Claude | `https://api.anthropic.com/v1/` | `claude-opus-5-5` | an Anthropic API key |
| OpenRouter | `https://openrouter.ai/api/v1` | any chat model id it lists | an OpenRouter key |
| Ollama (local) | `http://localhost:11434/v1` | a model you have pulled, e.g. `llama3.2` | none |
| LM Studio (local) | `http://localhost:1234/v1` | the model loaded in LM Studio | none |

Press **Save**. **Clear** removes everything. Any service that offers an OpenAI-style `POST /chat/completions` works. The address must be https; http is allowed only on localhost.

- **Claude:** Anthropic's OpenAI-compatible endpoint is `https://api.anthropic.com/v1/`. Piano61 adds the header that lets browsers call it directly.
- **Local servers** must allow requests from the app's web address. For Ollama, start it with `OLLAMA_ORIGINS` set to the app's origin (for example `OLLAMA_ORIGINS=https://your-site.example ollama serve`). LM Studio has a "Enable CORS" switch in its server settings.
- Chrome may ask permission to access devices on your local network the first time the app calls a local server; allow it.
- If a service blocks browser requests, Ask AI says "Couldn't reach the AI service (it may block browser requests)". Use a service that allows CORS, or a small proxy you host.

### Privacy and cost

- It sends, as note names and beat lengths: the flagged step and up to six steps either side, at their true octaves (the same notes the card's pickers show); the flagged step's reason; the key; Sa when the song's tonic was estimated; and the tempo. It also sends up to three other places in the song where the tune around the flagged note follows the same intervals (the note found there, moved to this passage's pitch, and whether that place is itself flagged), and how many times each note name is used in the unflagged tune. It never sends audio, the file name or the song title. The request stays under about 4 KB.
- A reply is read as a stream and refused if it grows past 64 KiB. A request that takes longer than 60 seconds is stopped, including one stalled while the reply is arriving.
- The base URL, model and key are stored in this browser only (`localStorage`, key `piano61.ai.v1`); clearing site data removes them. Because the key lives in the browser, use a key with a spending limit, and do not use a shared computer.
- Each press is one short request, roughly 500 to 1,000 input tokens and a few dozen output tokens. That is a fraction of a cent on small models and a few cents on the largest. Nothing is sent until you press **Ask AI**. Reasoning models can use many tokens on their hidden thinking, so a request can cost more than that: use a key with a spending limit. Local models cost nothing.

## 3. Why an OpenAI-compatible endpoint cannot do the transcription itself

The `/audio/transcriptions` endpoints of OpenAI-compatible services are speech-to-text models. They return words (and sometimes word timings), not notes, so they cannot turn a melody into piano keys. Chat models don't return reliable note timings from a recording either: some accept audio, but none is a note transcriber. That is why Ask AI is limited to a second opinion on features Piano61 already measured. Transcribing the notes needs a music transcription service; see **Optional cloud transcription** in the [user guide](user-guide.md).

## 4. Local preview server

`npm run preview` serves the app with a strict Content-Security-Policy (`connect-src 'self'`). That blocks calls to any external AI service (and to a cloud transcription endpoint), so Ask AI shows "Couldn't reach the AI service". The published site does not use that policy, so Ask AI works there. To try it locally, use `npm run dev`, or point Ask AI at a local server and allow it in the policy.
