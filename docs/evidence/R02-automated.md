# R02 automated regression

Date: 2026-12-12
Build: local workspace, Vite production bundle
Provider: Salamander development pack and fixture-sine. Not Yamaha 001.

## Commands

```
npm run typecheck
npm test
npm run build
PW_CHANNEL=chrome npx playwright test
python3 tools/s05_measure.py
```

## Results

- typecheck: pass
- unit: 44/44 pass
- production build: pass
- Playwright: 4/4 pass (Start/Ready/Panic, unavailable 001, forced-missing audio, phone keys)
- Browser session: Start reached Ready, C4/E4 played, record saved a take, Play/Pause/Panic, settings, dual-row, performance mode, 390×844 keys fill width, MIDI request returned denied
- S05: 401 zones, 0 uncovered, encoded 621.9 MB, decoded 1243.9 MB, max adjacent RMS delta 7.99 dB
- C01 fixture pitch: 427/440/453 and ±12 within 1 cent
- Device-only K04/R03 remain pending. No physical iPad attached.
- Seam listening was not performed.

## Remaining high issues

- Exact 001 identity blocked by S02/S07/E10
- Physical latency and glass qualification blocked by K04
- Phase 2–4 remain gated by R06
