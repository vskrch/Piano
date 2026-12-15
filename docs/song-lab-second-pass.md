# Song Lab second pass: repeats and Ask AI

Song Lab marks doubtful melody notes with a reason such as "Lead and note detectors disagree". Two optional helpers give a second opinion on those flags. Neither one clears a flag: only you do, by ear.

## 1. Automatic repeat check

Songs repeat phrases. After analysis, Song Lab compares each flagged melody note with the same spot in repeats of its phrase. It runs on your device, needs no setup and costs nothing.

- **How it compares.** It reads the notes around the flagged note outward on each side and stops at the first note that differs (usually a phrase boundary). A flagged neighbouring note also ends the phrase context.
- **How much evidence it needs.** At least 2 matching notes on each side, and at least 2 unflagged repeats that agree on the note, or 1 repeat with at least 6 matching notes in total. If the repeats disagree, nothing changes.
- **Confirmed.** If the repeats agree with the note already there, the flag stays but is relabelled "Matches the repeated phrase. Likely right." You still decide.
- **Corrected.** If they agree on a different note, the note is changed to match and the flag reads "Changed to match the repeated phrase. Check by ear." A correction is refused if the new note is outside the song's key or is never used elsewhere in the melody.
- **Limits.** A melody note that shares its step with other notes can be confirmed but is never changed. The check does not run on the Full arrangement.

These numbers are the current settings and may be tuned.

## 2. Ask AI (bring your own endpoint)

On a flagged step, open **Review notes**. If you have set up an AI helper, an **Ask AI** button appears. It stays disabled until you have played the original recording from the card (**Hear original here**, or the Original player). Playing the piano preview does not count, because the suggestion should come after you have heard the phrase itself.

The answer is one of:
- **AI suggests E4 · 60% sure — reason**, with a **Use E4** button. Nothing is applied until you press it.
- **AI thinks this note is right**.
- **AI thinks this is an ornament** (a slide or grace note around the main note).
- **AI can't tell**.

The AI cannot hear audio. It reads the notes around the flag, the key and the flag's reason, then judges musically. It can be confidently wrong, so its suggestion is never pre-selected, never applied for you and never removes the flag. Press **Confirm notes** or **Use E4** only after you have listened.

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

- It sends note names and durations for up to six steps either side of the flagged one, the flagged step's reason, the key and the tempo. It never sends audio, the file name or the song title.
- The base URL, model and key are stored in this browser only (`localStorage`, key `piano61.ai.v1`); clearing site data removes them. Because the key lives in the browser, use a key with a spending limit, and do not use a shared computer.
- Each press is one short request, roughly 500 to 1,000 input tokens and a few dozen output tokens. That is a fraction of a cent on small models and a few cents on the largest. Nothing is sent until you press **Ask AI**. Reasoning models can use many tokens on their hidden thinking, so a request can cost more than that: use a key with a spending limit. Local models cost nothing.

## 3. Why an OpenAI-compatible endpoint cannot do the transcription itself

The `/audio/transcriptions` endpoints of OpenAI-compatible services are speech-to-text models. They return words (and sometimes word timings), not notes, so they cannot turn a melody into piano keys. Chat models don't return reliable note timings from a recording either: some accept audio, but none is a note transcriber. That is why Ask AI is limited to a second opinion on features Piano61 already measured. Transcribing the notes needs a music transcription service; see **Optional cloud transcription** in the [user guide](user-guide.md).

## 4. Local preview server

`npm run preview` serves the app with a strict Content-Security-Policy (`connect-src 'self'`). That blocks calls to any external AI service (and to a cloud transcription endpoint), so Ask AI shows "Couldn't reach the AI service". The published site does not use that policy, so Ask AI works there. To try it locally, use `npm run dev`, or point Ask AI at a local server and allow it in the policy.
