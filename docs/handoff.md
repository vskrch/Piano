# Piano61 handoff

Playable internal piano at `npm run preview` → `http://127.0.0.1:4173`. Press Start.

Live installable PWA: `https://vskrch.github.io/Piano/`. It deploys from the `pages` branch with `.github/workflows/pages.yml`.

LAN iPad preview: `npm run ipad`, then `http://<LAN-IP>:4173`.

Sound: Salamander development pack, labeled **Development sound • Salamander Grand**. Fixture pack is pipeline-only. Neither is Yamaha 001.

New users start with a four-step tour (Middle C, finger numbers, practice loop); **Help** reopens it. Learn Steps has 18 lessons. Song Lab turns a local MP3 or the built-in sample into an Easy / Medium / Full map with key, tempo, chords, notes, acts, finger cues and a practice plan; for sung songs the melody comes from the separated vocals (Spleeter + CREPE). Regenerate the vocal models with `tools/export_song_models.py` (needs TensorFlow and PyTorch; see its header). A YouTube link is a watch-along reference; in the local dev/preview app, **Transcribe from link** fetches its audio through the same-origin helper and runs the on-device models. An optional cloud transcriber (off by default; https endpoint, explicit consent) builds the map from a service's notes, including YouTube links when no local helper is available, and falls back to the on-device models on any upload failure.

## Blocked

| Ticket | Missing |
|---|---|
| S02 | Yamaha grant, renderer, identity path |
| S07 | PSR-E383 digital tap / vendor vectors |
| E10 | Authorized provider |
| K04 | Physical iPad |
| R01 | S07 + E10 |
| R03 | K04 + R01 |
| R05 | R03 |
| R06 | R05 + owner acceptance |

Phase 2 cannot start until R06. Those tickets stay `todo`. Marking them `done` without R06 would violate the contract.

Owner statement "Full permissions granted" was re-probed. It does not supply a Yamaha grant, reference vectors, or an attached iPad. See `docs/evidence/permissions-reprobe.md`.

## Runnable

```
npm ci
python3 tools/plan.py check
npm run typecheck
npm test
npm run build
npm run preview
npm run ipad
npm run check:a11y
npm run check:pwa
PW_CHANNEL=chrome npm run check:pages
npm run check:perf
npm run check:audio
npm run check:songs
QUALITY_BROWSER=1 python3 tools/quality_score.py
```

Guide: `docs/user-guide.md`.
