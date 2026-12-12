# F01 repository audit

Date: 2026-12-12

## Starting inventory

- No application source, tests, package manager lock, or git history.
- Present: `SPECS/Piano61-Master-Prompt.md`, `SPECS/Piano61-Implementation-Spec.md`, `SPECS/Piano61-Tickets.csv`, `.agents/rules/antigravity-rtk-rules.md`.
- Full ZIP kit (`tools/plan.py`, `plan/tickets.json`, numbered specs, registry) was **not** in the checkout. Tickets CSV is treated as the authoritative ID list. A local `tools/plan.py` and `plan/` were created from that CSV.

## Environment

See `docs/baseline/environment.txt`.

- Node v26.11.1, npm 11.20.0, Python 3.15.0, ffmpeg 7.1.1
- git initialized empty
- No physical iPad attached in this session

## Baseline commands (empty app)

- `npm test`: not applicable before F03
- Device access: desktop only

## Unrelated edits

None. Specs left in `SPECS/`.
