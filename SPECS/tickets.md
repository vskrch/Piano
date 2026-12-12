# Implementation tickets

The dependency list controls order. Sizes are relative. X requires external evidence or review. Phase and ticket IDs are stable. See README.md for execution and status.

## Foundation

### F01 • Audit repository and baseline

Phase 1 | lead | S | app root / CI / docs | Needs no predecessor

Inventory instructions, client stack, existing tests, licenses, git changes and device access. Save a reproducible baseline.

**Accept when** Clean checkout instructions and actual baseline exit codes recorded. No unrelated edits.

### F02 • Pin model and audit reference data

Phase 1 | research | M | registry | Needs F01

Check S1–S5 revisions, voice ranges, split numbering, starred rows, kit boundaries and first program. Track unknowns.

**Accept when** Reconcile 650 unique slots and function numbers 001–063. Spot-check 001,007,012,258,283,284,304,650 against source.

### F03 • Create reproducible web workspace

Phase 1 | lead | M | app root / CI / docs | Needs F01

Reuse equivalent tooling or scaffold strict TypeScript, minimal Vite shell, Vitest and browser automation. Pin dependencies.

**Accept when** Clean install, typecheck, lint, unit smoke, production build and local preview succeed. Invalid types break CI.

### F04 • Profile actual capabilities

Phase 1 | device | M | src/diagnostics / tests/device | Needs F03

Add an early static boot fallback and probes for audio, inputs, codecs, storage, workers, MIDI and viewport.

**Accept when** Forced missing APIs show actionable states. No permission prompt at boot. Old bundle failure still exposes help.

### F05 • Choose engine adapter

Phase 1 | audio | M | src/engine | Needs F03

Compare native nodes and one maintained sampler on load time, scheduling, memory and renderer replacement. Write an architecture decision.

**Accept when** Reproduce the same note fixture and publish measured tradeoffs. No React dependency in engine.

### F06 • Add evidence and build controls

Phase 1 | qa | M | tests / evidence | Needs F03

Wire clean CI jobs, artifact hashes, local-only fixture paths, secret scanning and isolated preview configuration.

**Accept when** A deliberately failing test fails CI and private test inputs cannot appear in public build.

## Sound

### S01 • Establish rights inventory

Phase 1 | rights | S | private review / registry | Needs F02

Separate engine, waveforms, presets, effects, music, test captures and exports. Assign reviewer and list missing permits.

**Accept when** Unknown grant defaults to deny and a development asset cannot pass a public allowlist.

### S02 • Secure authorized 001 implementation

Phase 1 | rights | X | private review / registry | Needs S01

Obtain written offline delivery and reference validation scope, renderer build, deterministic entry point and provider support.

**Accept when** Reviewer records grant ID, version, rights scope and authentication of the identity path. Missing evidence blocks this ticket.

### S03 • Acquire and review development piano

Phase 1 | rights | M | private review / registry | Needs S01

Inspect actual candidate archives and notices. Select a cleared stereo multisample after comparing attack, tail, velocity, size and CPU.

**Accept when** Record hashes, author, transformations, license text, listening notes and development-only status. No placeholder rights.

### S04 • Build isolated sample converter

Phase 1 | packs | L | src/packs / scripts | Needs F03, S01

Convert supported SFZ or SF2 zones to a bounded manifest. Preserve root cents, loops, releases, levels and layers.

**Accept when** Fixture conversion is reproducible. Unsupported opcodes, path traversal, overlap and missing velocity ranges fail explicitly.

### S05 • Package playable development instrument

Phase 1 | packs | M | src/packs / scripts | Needs S03, S04

Create a full-range labeled internal pack and evaluate compact versus full source using the same phrases.

**Accept when** Every key and velocity resolves. Listen across seams and log peak memory. Independent stimulus is visibly marked.

### S06 • Prepare authorized comparison protocol

Phase 1 | qa | M | tests / evidence | Needs F02, F06

Generate probe cases, capture manifests, reference hash policy and negative-control comparison job.

**Accept when** Deliberate one-sample error and length difference fail. Missing case or input digest cannot pass.

### S07 • Collect independent reference baseline

Phase 1 | audio | X | src/engine | Needs S02, S06

Establish digital tap, deterministic reset and timing. Obtain repeated dry and factory vectors and private provenance.

**Accept when** Three bit-stable captures per case or reproducible vendor vectors. Unstable path is recorded as blocked.

## Engine

### E01 • Define event and provider contract

Phase 1 | audio | M | src/engine | Needs F05

Adapt contracts/engine.ts to the repository. Specify transport time, settings snapshots, channel scope, ownership and cancellation.

**Accept when** Fake provider replays deterministic equal-time events. Type tests prevent an untagged note release.

### E02 • Implement pitch and range math

Phase 1 | music | S | src/music | Needs F03, F02

Build note names, frequency, root cents, semitone and octave transforms plus explicit out-of-range behavior.

**Accept when** All 61 keys and transpose combinations tested. A4 is 440 at default. Octave doubles and cents correction has the right sign.

### E03 • Manage audio lifecycle

Phase 1 | audio | M | src/engine | Needs E01, F04

Implement one unlocked context, preparation states, suspend, interruption, resume and closed-context replacement.

**Accept when** Rapid Start taps create one live graph. Hiding during preparation cannot sound a stale note.

### E04 • Resolve and preload packs

Phase 1 | packs | L | src/packs / scripts | Needs E01, S04, E02

Validate hashes, zone coverage, pinning and bounded decode. Expose ready only after full range is resident.

**Accept when** Corrupt asset, abort and low-memory switch retain the previous pack. Playing causes zero fetch or decode calls.

### E05 • Render stereo voices

Phase 1 | audio | L | src/engine | Needs E03, E04

Implement buffer routing, velocity layers, pitch rates, interpolation, sample offsets, loops and release triggers.

**Accept when** Offline renders prove stereo and different attacks across velocity layers. Wrong root and bad loop tests fail.

### E06 • Implement polyphony and stealing

Phase 1 | audio | M | src/engine | Needs E05

Allocate deterministic strike and part handles. Bound tails. Instrument voice counts and steals.

**Accept when** 48 single-part notes coexist in test. Note 49 follows policy. Old callbacks cannot terminate replacement voices.

### E07 • Resolve ownership and pedal

Phase 1 | audio | M | src/engine | Needs E06

Track independent attack tokens, repeated keys, latched releases, panel sustain, CC64 and overlapping pedal owners.

**Accept when** Two presses of the same pitch release independently. Pedal lift preserves held strikes. Retrigger and partial release pass.

### E08 • Guarantee emergency silence

Phase 1 | audio | M | src/engine | Needs E07

Invalidate queued work, release buses, clear tails and controllers on panic, blur, hide and interruptions.

**Accept when** After panic no live or scheduled voices remain. Next note plays normally. Repeated panic is harmless.

### E09 • Control output gain and capture

Phase 1 | audio | M | src/engine | Needs E05

Add smoothed part and master gain, safe routing, test capture bus and dry bypass.

**Accept when** Dense chord produces no clipped samples at approved settings. Bypass nulls against dry fixture. Mute does not click.

### E10 • Integrate authorized provider

Phase 1 | audio | L | src/engine | Needs S02, E08, E09

Load approved engine and pinned preset 001 through the same input contract. Preserve its factory signal chain offline.

**Accept when** Pin build ID and grant. Probe dry and factory renders locally with no remote dependency or hidden substitution.

## Playing

### K01 • Build shared key geometry

Phase 1 | ui | M | src/ui | Needs E02, F04

Generate physical rectangles for all views, cropped edges, both rows, labels and hit regions.

**Accept when** 36 white and 25 black keys. Boundary, accidental gap, black priority, edge and random coordinate tests pass.

### K02 • Route concurrent touches

Phase 1 | input | L | src/input | Needs K01, E08

Implement down, move, exit, reentry, up, capture loss, touch fallback, no duplicate compatibility events.

**Accept when** Synthetic independent IDs, two touching one key and opposing glissandi yield expected token traces. No framework commit before attack.

### K03 • Deliver first playable grand

Phase 1 | ui | M | src/ui | Needs K02, S05, E09

Connect the prepared internal grand, Start, two octaves, range strip, hold pedal, gain, panic and development label.

**Accept when** Produce audio and input traces for a full-range scale, a held chord and rapid repeats in a browser. No key-time network calls.

### K04 • Test first slice on an iPad

Phase 1 | device | X | src/diagnostics / tests/device | Needs K03

Exercise physical glass, fingers at black-key boundaries, output latency, pedal and recovery before polishing.

**Accept when** Attach real device, route, event trace and recording. Record failures with linked corrections and retest severe defects.

### K05 • Implement adaptive key views

Phase 1 | ui | M | src/ui | Needs K03

Add overview, 1/2/3 octaves, dual row, custom dimensions, label variants, range anchors and performance mode.

**Accept when** Both extremes reachable in every view. Orientation changes release old tokens. No horizontal page drag.

### K06 • Calibrate expression

Phase 1 | input | M | src/input | Needs K03

Implement manual, position, pressure, estimated intensity, MIDI pass-through and response curves. Persist calibration.

**Accept when** Extreme values stay 1–127. Constant pressure is rejected. Identical touch position is repeatable. Confirm rendered dynamics.

### K07 • Support computer input

Phase 1 | input | S | src/input | Needs K03

Use physical key codes, range navigation, Space sustain and Escape panic with focus exclusions.

**Accept when** Auto-repeat, typing in search, focus loss and concurrent pointer plus typing do not duplicate or strand notes.

### K08 • Support external MIDI

Phase 1 | input | M | src/input | Needs K03, F04

Request ports explicitly. Normalize Note On zero, Note Off, channel, repeated keys, pedal, disconnection and panic.

**Accept when** Mock ports pass ordering, permission denial and disconnect tests. Confirm at least one available real route or record unsupported devices.

### K09 • Fit controls to real displays

Phase 1 | ui | M | src/ui | Needs K05

Build rails and drawers, themes, safe-area handling, focus navigation, accessible names and reduced motion.

**Accept when** All specified viewports retain reachable panic, legible state and usable keys. Keyboard-only and screen-reader control audit recorded.

## Piano

### C01 • Wire pitch and grand reset

Phase 1 | ui | M | src/ui | Needs K03, E02

Connect transpose, tune, octave, master, Grand and separate preference reset to real engine state.

**Accept when** Measure output at 427, 440 and 453 Hz settings and ±12 semitones. Returning to grand preserves takes and master.

### C02 • Support split and dual

Phase 1 | audio | L | src/engine | Needs C01, E07

Implement per-part settings, left boundary, layered right hand, per-part release and budget display.

**Accept when** Test 53/54/55, extreme splits, layered retrigger, octave and independent gain. Changing split while held loses no note-off.

### C03 • Build audible effects

Phase 1 | audio | L | src/engine | Needs E09, K03

Provide selectable reverb, chorus, sends, master EQ, bypass and offline impulse or algorithm loading.

**Accept when** Impulse and music renders show effective controls and dry bypass. No new clipping or frozen UI. Reproduce required 001 path.

### C04 • Browse and switch presets

Phase 1 | ui | M | src/ui | Needs K03, E04

Add search, categories, favorites, active versus staged status and atomic switches between internal fixtures.

**Accept when** Unavailable preset cannot play. Failed switch leaves old notes and previous selection valid. No duplicate fake instruments.

### C05 • Implement audio transport

Phase 1 | clock | L | src/clock | Needs E03, E08

Build tempo map, cancellation generation, scheduling horizon, phase-preserving changes and drift counters.

**Accept when** Offline 11, 120 and 280 BPM beat indices agree with analytic frame positions. Stopped generations never retrigger.

### C06 • Play a usable metronome

Phase 1 | clock | M | src/clock | Needs C05, K03

Add meter, first-beat accent, subdivision, tap tempo, visual beat, level and optional count-in.

**Accept when** Test 0/4, 3/4, 6/8, 5/16, extremes, UI stalls and live tempo change. No double click on start.

## Offline

### O01 • Install and cache shell

Phase 1 | offline | M | src/offline | Needs F04, F06

Add manifest, icons, standalone navigation, secure worker scope, boot shell cache and static fallback.

**Accept when** A fresh installed shell opens in airplane mode. Unavailable sound is accurately indicated.

### O02 • Persist local state

Phase 1 | offline | M | src/offline | Needs O01

Create versioned tables for preferences, pack pointers, favorites, takes and migration journals.

**Accept when** Upgrade fixtures from previous schema. Simulated failure preserves data. Corrupt preference resets only its field.

### O03 • Install immutable sound packs

Phase 1 | offline | L | src/offline | Needs O02, E04

Stage downloads, verify hashes, resume incomplete files, commit pointer atomically and retain last good version.

**Accept when** Interrupt at each commit boundary. Launch sees either complete old or complete new data. Bad hash cannot become Ready.

### O04 • Handle space and eviction

Phase 1 | offline | M | src/offline | Needs O03, C04

Add size display, quota handling, active pinning, cache reconciliation, repair, explicit removal and storage estimate.

**Accept when** Quota denial and missing cache trigger repair. No recording is deleted. Pinned content cannot be silently evicted by the app.

### O05 • Update and roll back safely

Phase 1 | offline | M | src/offline | Needs O04, E08

Coordinate worker upgrades across tabs, defer during active use and provide last-good rollback.

**Accept when** Upgrade during a chord and simulated failed boot preserve playback and local data. Prove rollback with a saved take in R04.

### O06 • Prove cold offline piano

Phase 1 | qa | M | tests / evidence | Needs O05, C02, C03, C06

Test fresh install, required assets, notices, offline restart, full range, controls and unavailable optional packs.

**Accept when** Terminate and reopen offline, play all 61 keys and save settings. No missing fonts, provider dependencies or surprise fetches.

## Recorder

### T01 • Journal timed performances

Phase 1 | takes | M | src/takes | Needs C05, O02, C02

Record ordered tokens, timing, velocity, state, bank, pedal, snapshots and relevant controls to chunked local storage.

**Accept when** Crash mid-take recovers committed chunks. Equal-time order and note pairing survive round trip.

### T02 • Replay and pause

Phase 1 | takes | L | src/takes | Needs T01, C06, C04

Implement playback, seek state, pause, stop, resume, count-in and synchronized key highlighting.

**Accept when** Offline original and replay fixture agree in event timing. Pause under sustain, cancel and missing pack tests pass.

### T03 • Manage local projects

Phase 1 | takes | M | src/takes | Needs T02, O04

Provide named takes, delete confirmation, non-destructive backup and versioned project export and restore.

**Accept when** Export, remove and reimport a take with settings. Malformed files cannot overwrite existing recordings.

### T04 • Export MIDI

Phase 1 | takes | M | src/takes | Needs T02, K08

Write SMF with timing, velocities, controllers, tempo, meter, bank and program handling plus loss warnings.

**Accept when** Independent parser confirms ticks and channels. Non-addressable preset cannot silently become 001.

### T05 • Render permitted WAV

Phase 1 | takes | M | src/takes | Needs T02, C03, S01

Implement offline stereo render, tail decay, cancel, size checks and per-provider export policy.

**Accept when** Read file independently. Verify duration, no clipped samples and correct header. Unsupported or denied route is explained.

## Qualification

### R01 • Prove 001 digital identity

Phase 1 | qa | X | tests / evidence | Needs S07, E10, C02, C03, C04

Run S1 and S2 across full grand corpus, edge controls, default FX, stress, repeats and negative controls.

**Accept when** No unapproved sound dependency. All required hashes and provenance reviewed, zero unequal samples and no omitted cases.

### R02 • Run automated regressions

Phase 1 | qa | L | tests / evidence | Needs K06, K07, K08, K09, O06, T03, T04, T05

Run unit, browser, offline audio, corruption, race, state-machine, stress and accessibility cases.

**Accept when** Publish reproducible artifacts for each qa case. No unresolved critical or high issue. Label device-only tests pending.

### R03 • Qualify real devices and routes

Phase 1 | device | X | src/diagnostics / tests/device | Needs K04, R01, R02

Measure touch-to-output, UI, memory, polyphony, recovery, listening and player feedback per route on final build.

**Accept when** Complete qa protocol on declared release matrix. Separate limited routes and oldest measured floor. No unsupported public claims.

### R04 • Rehearse private deployment

Phase 1 | lead | M | app root / CI / docs | Needs R02

Validate clean static production build, headers, offline worker, update and rollback locally or on authorized staging.

**Accept when** Revision A to B to A keeps a real test take. Integrity and denied-asset tests prevent leakage.

### R05 • Assemble release evidence

Phase 1 | qa | M | tests / evidence | Needs R03, R04

Rebuild authorized candidate, compare build hashes, audit scope, notices, docs, compatibility, support and restore.

**Accept when** Independent reviewer signs exact scope and evidence index. Production bundle contains only approved content.

### R06 • Accept complete piano release

Phase 1 | lead | X | app root / CI / docs | Needs R05

Review every P1 acceptance result. Seal the approved artifact, change log and rollback plan. Publish only with explicit permission.

**Accept when** Owner acceptance, immutable build and support matrix exist. Record publication separately. No candidate sound, missing grant or untested route presented as certified.

## Voices

### V01 • Freeze catalog import and licensing

Phase 2 | rights | M | private review / registry | Needs R06

Audit all IDs, prepare authorized names, define per-item grants, dependencies, test vectors and public allowlist.

**Accept when** A missing slot, duplicate approval or shared MIDI mapping never fakes a distinct preset. Empty coverage fails.

### V02 • Build full effects library

Phase 2 | audio | L | src/engine | Needs V01

Implement authorized inserts, reverb and chorus algorithms, EQ settings, recall and routing using all linked batches.

**Accept when** Each setting passes impulse, dry, musical, automation and factory chain comparisons. Verify off positions separately.

### V03 • Extend panel sounds

Phase 2 | packs | L | src/packs / scripts | Needs V02

Execute family batches in priority order. Implement envelopes, automatic dual setup, articulations, pedal selection and velocity behavior.

**Accept when** 257 numbered early slots and panel 283 certified individually. Exercise every star flag and all 12 articulated entries.

### V04 • Implement drums and SFX

Phase 2 | packs | L | src/packs / scripts | Needs V02

Add key maps, exclusive mute groups, one-shots and per-pad ranges for kits 258–282.

**Accept when** Every kit passes key, polyphony, choke, silence and velocity fixtures. Inspect 283 as a separate panel sound.

### V05 • Provide XGlite mapping

Phase 2 | packs | L | src/packs / scripts | Needs V02

Resolve 304–650 by canonical IDs and bank maps. Verify controller reset and special bank behavior.

**Accept when** 347 rows have approved audio and MIDI fixtures. Unknown programs return an explicit status.

### V06 • Implement harmony and arpeggio engine

Phase 2 | clock | L | src/clock | Needs V03, V04, V05

Route harmony, echo and arpeggio through transport, with direction, hold, quantization, velocity and kit dependency checks.

**Accept when** All 26 harmony and 152 arpeggio IDs have event and rendered fixtures. Test boundaries 026/027 and 178.

### V07 • Restore arpeggio presets

Phase 2 | audio | M | src/engine | Needs V06

Bind 284–303 to approved voice settings and patterns including left-hand triggers. Implement pedal hold behavior.

**Accept when** All 20 presets load their intended behavior. No preset is enabled by a single unsupported incoming program.

### V08 • Test catalog retrieval and switching

Phase 2 | qa | L | tests / evidence | Needs V07

Check search, downloads, recall, voice changes under sustain, offline pins and per-item identity after switch.

**Accept when** All 650 distinct slots reachable. Repeated switches remain within measured memory budgets. Missing dependencies block selection.

### V09 • Accept all voices and effects

Phase 2 | lead | X | app root / CI / docs | Needs V08

Run catalog completeness, rights and identity checks against the release build and repeat piano device suite.

**Accept when** No missing or provisional voice, pattern or effect. All P2 batches have item evidence and independent review.

## Arranger

### A01 • Implement section transport

Phase 3 | clock | L | src/clock | Needs V09

Model idle, sync, intro, main A/B, fill, ending, ritardando and cancel transitions at reference boundaries.

**Accept when** Transition table fixtures pass including double taps, fast changes, panic and live keys held across stop.

### A02 • Recognize chords

Phase 3 | music | L | src/music | Needs A01

Build tested Smart Chord and Multi Finger dictionaries with key signatures, inversions, partials and no-chord states.

**Accept when** Reference corpus passes in 12 roots including split boundary cases and shortcut fingerings.

### A03 • Render rhythm and bass parts

Phase 3 | audio | L | src/engine | Needs A02

Bind chord decisions to harmonized part voicing, transposition limits, drum routing and shared voice budget.

**Accept when** Bass follows changes without invalid jumps. Rhythm-only, absence of rhythm and polyphony under ten live fingers verified.

### A04 • Reproduce authorized styles

Phase 3 | packs | L | src/packs / scripts | Needs A03

Run style batches for 001–260, including section transitions, fills, tempo, one-touch voices and loops.

**Accept when** Every section and transition compared. 090 and 252–260 behave correctly when accompaniment is disabled.

### A05 • Manage expansion styles

Phase 3 | offline | M | src/offline | Needs A04

Support validated SFF compatibility scope, registration, file transfer and 10 external slots.

**Accept when** Install ten valid fixtures. Extra file, malformed input and canceled replacement preserve the original data.

### A06 • Program automatic progressions

Phase 3 | music | L | src/music | Needs A04

Implement 50 chord timelines including nonstandard meters, transposition and safe stop.

**Accept when** Each progression matches chords, bars, loop and rendered comparison. Switching keys never leaves an old chord held.

### A07 • Recall setups and registrations

Phase 3 | ui | L | src/ui | Needs A06

Load 200 approved setups, context-dependent 000 and ten stored snapshots with style, transpose and voice freeze flags.

**Accept when** Test all snapshot slots, freeze combinations, missing packs and restart. Per-setup settings match.

### A08 • Implement Duo

Phase 3 | audio | M | src/engine | Needs V09

Create independent left and right ranges, levels and octave settings with balance and separate stereo modes.

**Accept when** Default boundary 66 and user boundaries tested. Both parts play equivalent ranges with isolated releases.

### A09 • Play MIDI songs

Phase 3 | takes | L | src/takes | Needs V09

Safely parse SMF formats 0 and 1, voices, tempo, controllers, guide tracks, part mute and looping.

**Accept when** Valid multi-tempo songs match the independent event timeline. Reject oversized and malformed input without playback.

### A10 • Deliver exact song arrangements

Phase 3 | rights | L | private review / registry | Needs A09, A04

Obtain authorized sequences, settings, versions and usage rights for demos, songs and tutor assets. Implement demo group and order.

**Accept when** Each of 125 items passes full event and audio comparison. No alternate arrangement is counted.

### A11 • Implement learning modes

Phase 3 | learn | L | src/learn | Needs A10

Implement step-based goals, listening, timing, waiting, guide, adaptive tempo, A–B repeat, part selection and saved progress.

**Accept when** Known wrong, late, early and correct input exercises produce reviewed outcomes. Test loop edge notes.

### A12 • Implement rhythm and touch training

Phase 3 | learn | M | src/learn | Needs A11

Score relative timing and dynamics for 116–125. Calibrate input latency and show limits of fixed touch.

**Accept when** Fixtures test timing and strength independently. No fabricated pressure score when hardware lacks it.

### A13 • Support two-track recording

Phase 3 | takes | L | src/takes | Needs A09, A03

Add at least five user songs, two aligned tracks, mute, overdub, backing capture and safe overwrite.

**Accept when** Exercise 10,000 note events as note pairs per project, both tracks and independent recovery. Report proprietary format gaps.

### A14 • Connect MIDI and audio routes

Phase 3 | input | L | src/input | Needs A09

Implement local control, initial send, clock receipt, route permission, safe audio input levels and loopback guard.

**Accept when** Test supported USB paths and disconnect. No hidden microphone activation or feedback. Record unsupported endpoints explicitly.

### A15 • Add melody suppression

Phase 3 | audio | M | src/engine | Needs A14

Implement suppression and pan controls for eligible stereo sources with bypass and input gain.

**Accept when** Center and offset fixtures show measured suppression and side effects. Verify audible bypass and muted input safety.

### A16 • Audit settings and power behavior

Phase 3 | qa | M | tests / evidence | Needs A05, A07, A08, A12, A13, A15

Audit all function rows, backup and reset, auto power-off equivalent, unsupported hardware and file compatibility.

**Accept when** Each of 63 functions has a test or precise hardware limitation. No silent software gap. Idle timeout never loses a take.

### A17 • Accept complete functional scope

Phase 3 | lead | X | app root / CI / docs | Needs A16

Verify every batch, authorization, golden event stream, sound and route, documentation and release rollback.

**Accept when** All software rows pass. Any unavoidable hardware difference is named and excluded from claims. Independent musician and rights review complete.

## Extras

### X01 • Extend to 88 keys

Phase 4 | ui | M | src/ui | Needs A17

Offer MIDI 21–108 with approved playable coverage, visual comfort and saved range.

**Accept when** A0 and C8 work. Standard mode preserves all certified 61-key vectors.

### X02 • Teach chords and scales

Phase 4 | music | M | src/music | Needs X01

Add chord dictionary, real-time detection, scale guidance and alternate spellings with optional overlays.

**Accept when** Review inversions and ambiguous examples. Hiding hints restores original view with unchanged output.

### X03 • Practice raga and microtonal pitch

Phase 4 | music | L | src/music | Needs X02

Add a movable tonic, configurable cents, raga-specific ascending and descending practice and saved tunings.

**Accept when** Musician reviews intonation and examples. Reset returns to certified equal-temperament behavior.

### X04 • Offer Indian instrument packs

Phase 4 | packs | L | src/packs / scripts | Needs X03

Commission or clear harmonium, tanpura, veena, tabla and mridangam packs and tempo-aware accompaniment.

**Accept when** Performer grants and musician-reviewed articulation, drone and rhythm fixtures for each released pack.

### X05 • Add notation and coaching

Phase 4 | learn | L | src/learn | Needs A17

Import permitted lesson material, display notation or falling notes, adjust speed and isolate hands with local analysis.

**Accept when** Known score events align after pause and tempo edits. Feedback separates rhythm, pitch and missing data.

### X06 • Enable local composition

Phase 4 | takes | L | src/takes | Needs A17

Add safe pack imports, backing tracks, loop overdubs, multitrack mixer, user presets and optional advanced effects.

**Accept when** Reject malformed imports. Test loop seam, undo, export and project round trip without overwriting factory presets.

### X07 • Provide optional synchronization

Phase 4 | offline | L | src/offline | Needs X06

Only if requested, design opt-in encrypted transfers, conflict copies, revocation, deletion and offline continuity.

**Accept when** Two devices editing offline retain both versions. Sign-out leaves local piano working. No transfer before opt-in.
