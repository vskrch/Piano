# Piano61 handoff

Playable internal piano at `npm run preview` → `http://127.0.0.1:4173`. Press Start.

Sound: Salamander development pack, labeled **Development sound • reference match pending**. Fixture pack is pipeline-only. Neither is Yamaha 001.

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
```

Guide: `docs/user-guide.md`.
