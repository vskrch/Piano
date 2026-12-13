# Piano61

Independent offline touch piano. Behavioral reference: Yamaha PSR-E383. This is not Yamaha software.

The included Salamander Grand uses stereo recordings of a Yamaha C5 acoustic piano under CC BY 3.0. The app labels it **Development sound • Salamander Grand**. Exact voice 001 release requires an authorized engine, grant and PCM-equal reference path.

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

The compact default pack ships in `public/packs/practice-grand`. The larger S05 development pack in `public/packs/dev-grand` is optional and gitignored. See [NOTICE](NOTICE) for attribution.

Open **Learn Steps** for six guided lessons. In **Song Lab**, upload a local audio file to generate a practice map with on-device Basic Pitch. A YouTube link serves as a reference paired with a local audio copy. The analysis assets load on the first upload.

## Tickets

```bash
python3 tools/plan.py next
python3 tools/plan.py list --phase 1
```

User guide: `docs/user-guide.md`.
Contract: `MASTER_PROMPT.md`, `AGENTS.md`, `SPECS/`.
