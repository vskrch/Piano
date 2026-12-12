# Piano61

Independent offline touch piano. Behavioral reference: Yamaha PSR-E383. This is not Yamaha software.

Exact voice 001 release stays blocked until an authorized engine, grant, and PCM-equal reference path exist. The current internal sound is Salamander Grand Piano (CC-BY), labeled **Development sound • reference match pending**.

## Clean checkout

```bash
npm ci
python3 tools/plan.py check
npm run typecheck
npm test
npm run build
npm run preview
```

Open `http://127.0.0.1:4173`, press **Start**, then play.

Development pack: `public/packs/dev-grand` (local, gitignored). Pipeline fixture: `public/packs/fixture-sine`.

## Tickets

```bash
python3 tools/plan.py next
python3 tools/plan.py list --phase 1
```

User guide: `docs/user-guide.md`.
Contract: `MASTER_PROMPT.md`, `AGENTS.md`, `SPECS/`.
