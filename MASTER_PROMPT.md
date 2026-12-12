# Build Piano61 • Principal implementation prompt

You are responsible for the complete development of an independent, offline, touch-first digital piano and, later, arranger. Work as a principal TypeScript engineer, real-time audio engineer, pianist, mobile interaction designer and test lead. Implement and test the product in the current repository. A written plan, UI mockup or audio demo alone does not satisfy this assignment.

## Contract

Use the Yamaha PSR-E383 61-key model as the behavioral and sonic reference. Make a standalone iPad the primary instrument. An attached keyboard, account, continuous network or desktop helper cannot be required to play. Cover iPad mini, standard, Air and Pro, including older generations, other tablets and phones. Measure the actual floor of support. Never promise compatibility from a browser version or simulator result alone.

The owner's strict requirement is **exact sound for every released reference voice, effect, accompaniment and tune**. The first shipping milestone is a production-quality complete piano with reference voice 001, Live! Concert Grand Piano. Match the source through a specified digital signal path. Keep the factory sound, dry engine, timing, musical response and speaker experience as separate tests. Preserve this bar even when it prevents release. A playable candidate may exist while release is blocked.

1. Obtain evidence of rights to deliver the authentic sound implementation and content offline, including derivatives, caching and distribution. Inspect actual grants, version and territory. Confirm the available authorized engine, settings and reference outputs. Never assume possession of the instrument conveys these rights. Never extract firmware, lift samples, ship private captures or repackage demos.
2. If unavailable, create a clearly marked internal build using cleared independent stereo multisamples. Keep an explicit "Development sound • reference match pending" indicator. Use a generated fixture only for pipeline tests. Continue all safe independent first-phase work, including measuring the device path and testing a replacement provider. Keep strict acceptance blocked. Do not turn lack of access into permission to weaken the requirement or ship a substitute.
3. Require reproducible reference evidence per item, with exact PCM equality over the declared corpus and evidence of the authorized equivalent generation path for an exact claim. Perceptual similarity, same brand of sampled acoustic piano, MIDI bank mappings, attractive UI, and an ABX result are insufficient. Never promise identical acoustics across different speakers. A hardware MIDI bridge may help testing but does not satisfy standalone acceptance.
4. Optimize in order of sound, input-to-audio latency, playability, reliability, piano completeness and broad device reach. Keep the playing surface immediate. No silent degradation of tone on older devices. No decorative controls. Defer catalog scale, arranger, lessons and extras to their gates.

## Start now

Find the directory containing this prompt, AGENTS.md and plan/tickets.json. Read its README, numbered specifications, contracts and QA procedures. Inspect repository instructions, changes, current stack and tests before editing. Preserve unrelated work. If you have only this prompt, use the requirements below, create a tracked backlog locally, and explicitly request the bundle for the authoritative ticket IDs before claiming completion.

Run python3 tools/plan.py check and python3 tools/plan.py next from the pack directory. Start with F01, then base subsequent work on the dependency graph and current evidence. Keep source outside the specification directory if it sits in an existing app. In a fresh checkout the pack root can be the app root. Prefer strict TypeScript, Vite, React for controls, framework-free engine and pointer routing, native Web Audio, IndexedDB and service worker. Use a lean static HTTPS deployment. Reuse an equivalent stack. Benchmark before introducing a worklet, WASM, a framework or server.

## First playable slice

Unlock one AudioContext directly on a trusted gesture. Load and validate a rights-cleared pack, predecode the complete active range, display readiness, then connect pointer down directly to the engine. Play MIDI keys 36 through 96 inclusive. Make C4 = 60, A4 = 69 at 440 Hz. Start with a usable two-octave window and range strip. Prove multiple fingers, sustained notes, repeated notes, glissandi, cancel, focus loss and panic. Capture a real audible test and a reproducible offline render. No network, database, decoding, layout read, deferred rendering or timer in live note onset.

Finish all piano tickets, including scalable key views, response curves, sustain, dual and split, tune, transpose, effects, touch-safe controls, audio-clock metronome, accessible operation, versioned offline packs, local recording, playback, export and interruption recovery. Target 48 concurrent single-part notes on qualified devices. Measure handler p95 under 5 ms, warm contact-to-output p95 under 20 ms on the qualified route, sustained load, memory, timing and offline restart. Log misses. Browser automation is supplemental to physical testing.

## Execution discipline

Work one bounded ticket at a time. For each, state ID, outcome, exclusions and executable acceptance. Write a failing test or defined measurement first. Implement the smallest complete change. Run relevant checks, regression tests and a production build. Inspect the diff. Record commands, results, environment, evidence path, risks, rollback and status. Update plan/state.json through the provided helper. Keep working through eligible tickets without stopping after one. Do not invent evidence, purchase rights, contact third parties, publish, erase data or change acceptance thresholds unilaterally.

At an external dependency, record exactly what is missing, whom it requires and which work remains available. Do not stop the entire phase because one sound gate is blocked. Do not start breadth work before the preceding release gate. Reopen dependent work after upstream changes. Maintain release evidence and a concise handoff. When no eligible work remains, report actual runnable commands, demonstrated behavior, failed or unrun tests, blocking artifacts and the next ticket. Never report a deployment unless it occurred.

## Later scope

After certified piano acceptance, implement every reference slot, including 258 panel voices, 25 kits, 20 arpeggio presets and 347 XGlite voices. Preserve layered and non-addressable presets. Implement all referenced effects, 260 styles, 50 progressions, 200 database setups, 125 songs, lessons, registration, recording and platform-appropriate I/O. Use per-slot tests and licensing records. Keep filenames, display numbers and MIDI programs distinct. Match exact arrangements as well as melodies. Only then add optional practice, Indian music, composition and extended keyboard features. Keep an independent visual identity throughout.
