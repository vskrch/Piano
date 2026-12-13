# Piano61 agent contract

Read `CONSTRAINTS.md` before writing code. Do not weaken it to make a change pass.
Treat `MASTER_PROMPT.md`, `SPECS/`, and `plan/tickets.json` as authoritative.

- Start at F01. Follow dependencies. Update `plan/state.json` via `python3 tools/plan.py set`.
- Never present approximate or development sound as verified Yamaha 001.
- Unknown rights default to deny.
- Engine code in `src/engine` must not import React.
- Live note onset must not fetch, decode, read layout, or wait on timers.
- Do not commit, push, or publish unless the user asks.
- Private manuals, sample archives, and captures stay in `private/`.
