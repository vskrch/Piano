# F04 capability probes

Date: 2026-12-12
Route: local preview `http://127.0.0.1:4173/?forceMissing=audio`

## Results

- Boot does not call `requestMIDIAccess`.
- `?forceMissing=audio` shows `Web Audio is unavailable. This browser cannot produce piano sound.`
- Start stays disabled.
- Hidden boot fallback uses `display: none`.
- Old-bundle help remains in `index.html` if the module never mounts.

Physical iPad capability floor remains untested.
