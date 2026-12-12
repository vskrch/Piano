# Piano61 • Implementation specification and ticket book

**TL;DR** Build an independent, offline touchscreen piano for iPad first. Start with a playable development sound and use an explicit release gate for authentic voice 001. Require authorized content, reproducible matching digital output and physical device qualification. Expand only after the complete piano passes.

This reading copy contains the seven specifications, release test protocol and all 88 parent tickets. The ZIP includes the executable planning tools, 153 catalog batches, full numeric mappings, test stimuli, prompt and progress files. Paths below refer to that extracted kit. This is a plan, with no instrument implementation or rights included.

# 01 • Product and milestone contract

A player opens an installed tablet app on a music stand, activates sound, chooses a playable key width and performs offline. A chord must start together, decay naturally and stop predictably. The pianist must be able to return instantly to grand piano and recover from an interruption without a stuck tone.

## Scope and sequencing

| Gate | What a musician can do | Evidence required |
|---|---|---|
| Lab slice, internal | Play a real multisampled piano, move range, sustain and stop | Recorded demonstration, pitch renders and event trace. A candidate is always marked. |
| P1, complete piano | Perform, practice, save and replay offline with 001, all piano controls and certified sound | R06, including rights, exactness, physical qualification, restore and release rehearsal |
| P2, voices | Select every voice with its associated articulation, layers, arpeggio behavior and effects | V09 and per-item evidence. Phase 2 includes the pattern engine needed by dependent voices. |
| P3, arranger | Accompany, learn, record multiple parts, play the same tunes and recall setups | A17 with item-level coverage, capability report and explicit hardware exclusions |
| P4, extras | Extend practice, composition and Indian music workflows | Separate opt-in features. Preserve certified preset behavior. |

P1 is piano-first. One exact concert grand is mandatory. Prioritize other acoustic pianos, electric keyboards, organs and mallets in registry/priority.csv. Add to P1 only if separately certified and the default piano remains qualified. A second part can use the same approved sound at another octave, with independent level. Test distinct packs internally. Never count such a configuration as a new voice. Any effect used by a released preset must be certified with it. Broader P2 work cannot postpone fixes to P1.

## Primary user journeys

1. **First run.** Explain the required local download with size, license and available space when known. Allow retry and cancel. A trusted Start Audio action unlocks the engine. Offer progress, no queued notes. Show Ready only after preflight. After installation demonstrate a cold launch in airplane mode.
2. **Return.** Restore a safe master volume and last valid preferences. Never auto-start output. Present a single obvious play action and selected usable voice. Preserve locally saved performances even when the active pack is missing.
3. **Performance.** Play with both hands. Tap Grand to end current sound smoothly, select 001, disable active layers and restore piano sound defaults. Preserve master level, layout, saved takes and favorites. Keep full settings reset distinct, confirmed and non-destructive to recordings.
4. **Practice.** Change tempo, enable a count-in, record, pause, resume and export. A tempo change must preserve musical phase. Show which sound version a take requires.
5. **Recovery.** Panic is always reachable. On rotation or interruption clear held inputs, stop pending scheduled sources, preserve the take and recover via one explicit action if required. A missing pack offers repair without unexpectedly playing notes.

## Boundaries

No account, cloud, ads, subscription, AI inference or backend in P1. Product name is provisional and independent. Do not present the app as Yamaha software. Treat exact digital output, feature behavior, playing feel and loudspeaker response separately. A browser cannot supply physical key travel, battery chemistry, jacks or speakers. Log these as hardware-specific in the parity report. Do not label missing software capabilities hardware exclusions.

The user requested historical iPad coverage. Offer every generation a diagnostic path including a static explanation for browsers unable to execute the app bundle. Report qualified, limited, unsupported or untested per actual model, OS, browser, installation mode and output route. A floor is the oldest proven combination in each family, never an extrapolation to every newer or older device.


---

# 02 • Exact sound contract

**Do not release an approximate substitute under this specification.** A reference name, the same bank and program, an acoustic sample library, or a favorable listening test cannot establish identical output. The public manuals describe features and mappings. This bundle contains no Yamaha engine, samples, songs, styles, rights grant or hardware captures.

## Close the highest risk first

The product owner or licensing lead must obtain a documented grant for the relevant engine, waveforms, preset programming, effects and any music or accompaniment data. Request a supported local rendering interface or authorized implementation, reference build identifier, test vectors and digital comparison point. Confirm browser delivery including recoverable downloaded bytes, persistent offline use, format conversion, commercial scope, territories, updates, export rights, term, notices and termination. Check music, composition, arrangement, performance and recording rights separately. Store approval references privately. A hardware purchase, reference recording, free download or public-domain composition does not settle these permissions. Do not send requests without permission.

| Path | Can advance engineering | Counts as exact standalone release |
|---|---|---|
| Authorized local renderer and content, known build and reference outputs | Yes, validate on device | Only after the two gates below |
| Authorized sample set without matching synthesis, controllers and effects | Yes, within grant | No, missing path evidence |
| Keyboard playing MIDI sent by a test host | Useful reference, subject to device support | No, depends on hardware |
| Independent cleared piano or commissioned recording | Development, auditions and performance tests | No |
| Proprietary ROM, repackaged demos, unlicensed recordings | Exclude | No |

### Gate S1. Rights and signal path

Tie each public item to a provider version, source and transformed digests, grant ID and reviewer. Deny by default. Confirm the renderer can operate locally and deterministically under the permitted delivery model. Document how the provider attests to the same algorithms, presets and assets or equivalent implementation over the claimed domain. Verify exactness before browser resampling at a defined digital bus. Separately test the actual output path and musical response. If the only accessible reference is analog, nondeterministic or unavailable, record that limitation and block exact certification. Do not promise the same acoustic pressure from iPad and keyboard speakers.

### Gate S2. Reproducible digital equality

1. Obtain authorized reference vectors or a verified PSR-E383 digital capture workflow. Yamaha specifies stereo USB audio at 44,100 Hz and 16 bits. First establish whether the chosen path exposes the required reference bus unchanged. Disable input loopback, monitoring feedback, OS effects, normalization and SRC. Record firmware, input channel, provider, clock, format, reset, tempo, touch mode, level, EQ, pedals, DSP, reverb, chorus and every preset parameter. Confirm by replaying known control signals. Never assume USB input and panel performance apply the same effects.
2. Initialize identical state, including envelope tails and effect phases. Render the same timestamped events three times on each side. Require repeatable PCM hashes within each side. If initialization, timing resolution or random modulation prevents that, keep strict status unresolved. Request deterministic test access. Retain the raw files privately. Do not choose a favorable take.
3. Fix frame zero from the same reference marker and declared latency before comparing. Preserve pre-roll and full tails. A single documented acquisition offset may be corrected upstream using that marker, never by optimizing against the music. Verify sample rate, channels, format, length and every signed PCM sample. No gain adjustment, trimming to hide discrepancies, channel swap, EQ, time stretching or tolerance. Compare the whole stream using tools/pcm_compare.py. A single differing sample fails. Record both file hashes, PCM hashes, first mismatch, maximum error, settings, case IDs and review decision.
4. Use a different control render with a changed note or one altered sample and require failure. Ensure neither input is derived from the other. The comparison tool cannot authenticate the source. Require independent review of provenance, signal path and coverage. A passing vector proves only that vector. Never generalize a finite corpus to universal identity.
5. Repeat for every shipped sound and dependency. Fail closed if any required item is absent, changed or unapproved. Build a new evidence set for renderer, pack, mapping or relevant DSP changes. Record the exact claim and limits in the release report.

## Corpus

Use qa/probes.csv and the generated MIDI files for reproducible, musically neutral inputs. They are stimuli, never a source of sounds. Start with MIDI 36, 48, 60, 69, 72, 84 and 96 at velocities 1, 32, 64, 96 and 127. Compare dry and factory 001 before scaling up.

- For 001 cover every key and velocity 1 through 127, short and long holds, pedal up and down, dry and factory. Test tails to measured silence or a fixed documented comparison window for indefinitely looping sounds. Generate partitions with tools/probes.py --full and run in batches with state reset. Add layer boundaries and adjacent velocities, pitch shifts, repeated strikes, trills, triads, ten-note chords, pedal repedaling, 48/49 voice pressure and interruption.
- For each additional instrument apply the same grid over its playable range with appropriate articulations, round robins, percussion key maps, choke groups, controls, envelopes, crossfades and inserts. For single- and double-star entries use panel setup or an authorized fixture. A bank selection alone is invalid.
- For every tune, rhythm or style compare the authorized event sequence, arrangement, instrumentation, tempo map, accent, loop, controller and end state, plus full rendered output. Test arranger transitions in multiple keys and chord qualities, intro to first downbeat, A/B fills, ending and ritardando. Store exact reference identifiers for simultaneous voices. A different arrangement stays a candidate.
- Keep an independent held-out set of player phrases, dense pedal changes, sparse tails and velocity boundaries for regression. Never normalize production captures. Only listening copies may be level-matched.

## Internal audition and debugging

For early builds measure pitch in cents against stable partials and against reference stretch, onset, RMS and peak, spectral bands, decay, release shape, stereo correlation, seam clicks, clipping and memory. Compare dynamics across adjacent velocities. Report ranges by register. Test at matched monitoring levels and fixed headphones with randomized A/B and concealed repeats. Log the pianist's preferred attack, realism, repetitiveness, touch control and artifacts. Distinguish inability to hear a difference from evidence of equality.

| Independent candidate from FreePats | Published facts | Trial decision |
|---|---|---|
| Salamander Grand Piano V3+2020-06-02 | Alexander Holm, sampled C5 acoustic piano, 16 layers, minor-third spacing, 48 kHz 24-bit, SFZ FLAC 707 MiB, CC BY 3.0 | First audition. Compare full source to compact derivatives for latency and continuity. Preserve release samples and attribution. |
| YDP Grand Piano 2016-08-04 | Disklavier multisamples, SF2 36 MiB, CC BY 3.0 | Smaller second candidate. Verify source notice, conversion and dynamic response. |
| Upright Piano KW 2022-02-21 | Acoustic upright, stereo two layers, SFZ FLAC 32 MiB, CC0 per listing | Secondary timbre and switching fixture. Never a concert grand substitute. |

Source is S7 in specs/07-sources.md. Confirm each downloaded archive, notices and scope before use. No archive was downloaded or auditioned for this plan. Source sizes are downloads, not decoded memory. Only the candidate branch may optimize by reducing layers or changing timbre. Keep an auditable conversion manifest with roots, tuning, zones, fades, loop units, releases, gain and any omitted SFZ/SF2 operations. Reject unsupported operations rather than silently altering them.


---

# 03 • Engine and application design

Use one static app with small modules. React and Vite are defaults for a new repository. Use TypeScript strict mode and DOM or lightweight canvas rendering with equivalent accessible controls. Start with native scheduled AudioBufferSourceNodes, GainNodes and reusable buses. Compare a small sampler library on the same tests for loader control, fidelity, overhead, bundle and legacy support. Use an AudioWorklet only if a measured scheduling or DSP requirement warrants it. An authorized provider may require its own DSP or WASM. Keep it behind the contract. Avoid a second live context or a remote synthesizer.

## Ownership

| Directory | Responsibility and boundary |
|---|---|
| src/music | Pure pitch, temperament, note names, tempo, time signatures and bounds |
| src/input | Pointer, touch fallback, typing, MIDI, panic and ownership |
| src/engine | Graph, voice IDs, allocator, envelopes, provider adapter, effects and shutdown. No React dependency |
| src/packs | Registry, validation, preparation, memory and version leases |
| src/ui | Keyboard geometry, visible controls, visual mirrors and accessibility |
| src/clock | Audio clock, metronome, transport, tempo map and scheduler |
| src/takes | Append-only events, replay, export and recovery |
| src/offline | IndexedDB, worker, caching, updates, migration and quota |
| src/diagnostics | Capability and bounded measurements, local export |
| src/arranger, src/learn | Later pattern state machines and lessons |
| tests, scripts | Unit, offline render, browser, device and build checks |

Use contracts/engine.ts as a starting seam. No UI reads on the event path. Origin and stable event ID survive routing. Keep input time and audio time distinct. UI consumes coalesced snapshots at animation frames. Immediate engine events are independent of those frames. Treat settings and preset changes as immutable versions. Serialize the actual settings or a resolvable version with each take.

## Initialization and voice lifecycle

1. Probe capabilities without asking for unrelated permissions. Unlock or resume a single interactive AudioContext synchronously from the gesture before awaiting I/O. Log actual sample rate and reported latency. Prepare the selected pack outside performance. States are locked, preparing, ready, interrupted, recovering and unavailable. Prevent double starts and never replay stale touches.
2. An input source owns a unique token per attack. Snapshot pitch, zone, version, layer and channel at onset. Handle repeated MIDI note-ons with a FIFO per port/channel/key. Treat velocity-zero Note On as release. Match keyboard codes and pointer IDs independently. New same-key strikes retrigger. An old release cannot silence a newer attack. Ignore duplicate offs and stale callbacks. Release all ownership on port loss, pointer cancel, page hide or panic as appropriate.
3. Split using the physical key before transposition. Initial rule is left through the split key inclusive, right above. Qualify the boundary on hardware with 53/54/55 and correct if needed. Route right to Main plus optional Dual and left to Split. Support part volume 0 to 127, octave -2 to +2 and independent sends. Keep viewport navigation separate. Preserve voice allocation until release even if the control changes.
4. Pedal sources are independently held per scope and combined logically. CC64 values 64 and above mean down. A released key while down is latched. Final pedal up releases only latched strikes. Real piano samples decay even while held. Stop source on natural end, completed release, steal or panic. Loops require explicit loop points and authoritative note termination. Never kill a valid sustained organ solely because time elapsed.
5. Allocate a logical strike per sounding part. Track additional component streams, releases and crossfades separately. Reserve capacity for 48 simultaneous single-part notes. Test layered demand separately. At capacity select a quiet releasing voice, then the quietest latched voice, then oldest held as last resort for the candidate. Use deterministic tie-breaks and a short tested gain ramp before cleanup. Bound overlap tails and log steals. Reference-specific behavior supersedes this heuristic for strict mode.
6. Keep a cancelable set of queued sources including clicks and playback. Panic invalidates the scheduler generation, clears pedal, pointers and active tokens, fades buses safely, stops queued audio and clears effect tails. Repair state after suspend. Never replay a chord upon foreground. Recreate a closed context only after disposing the old graph.

## Pitch and sample mapping

Scientific notation uses note 60 = C4. Reference labels may use a different octave number. Store MIDI integers, including hardware split 54. Default equal temperament target in Hz is A4 × 2^((n - 69)/12), with n = physical key + transpose + 12 × part octave. For a measured root r referenced to A440 with positive sharp deviation c cents, rate = 2^((n - r - c/100)/12) × A4/440. Preserve deliberate stretch tuning when matching a provider. Do not apply tuning twice. Browser decoding may resample to context rate. Use seconds for buffer offsets derived from source frames and original rate.

Keep events 0 through 127 on MIDI wire. Handle extrapolated virtual pitches explicitly within provider bounds. Require base 36 to 96 and test combined extrema, including n = 0 and 132. Unsupported combinations must be exposed and block applicable parity. Never wrap or silently clamp pitches. Compare reference behavior for extremes and non-pitched kits. Verify stable pitches with offline renders and octave ratios using calibrated fixtures. Do not conflate a pitch label with measured output.

## Pack contract and resource budgets

Validate the manifest shape and semantics before activation. Include immutable version, provider, grant reference, digest per asset, encoded bytes, source sample rate, frame count, channels, root and cents, inclusive key and velocity spans, trigger, gain, loop start inclusive and end exclusive, release policy and optional exclusive group. Use explicit overlap rules for crossfades. The base contract allows no ambiguous overlaps. A proprietary renderer uses the same event and evidence interfaces with its own private manifest. No license secret belongs in the client.

Preflight every allowed key and velocity. Decode with bounded parallelism. Make the full active range instantly playable, including hidden keys and layers. No fetching on play. Compute peak resident bytes including temporary encoded buffers, Float32 decoded frames × channels × 4, loader duplication, both versions during transitions, IRs and tails. For example 21 roots × 4 layers × 6 seconds × 48,000 frames/s × 2 channels × 4 bytes is 193,536,000 bytes before overhead. Measure peaks on real devices. Pin active and sounding packs. Evict unused decoded data by least recent use. If double loading exceeds the budget, offer a stopped switch with rollback. Preserve the original on any failure.

Candidate routing is stereo sample to envelope, part gain, optional approved insert, parallel chorus and reverb returns, master EQ, main gain and output. Provide dry bypass. Smooth control changes. Check summed peaks, DC and clipping. Do not insert a lookahead limiter or sample-rate conversion into a certified path without revalidation. Keep metronome monitoring separately routable from recording.

## Scheduling

Live events use the earliest safe audio time. Scheduled events use absolute context timestamps. Initial look-ahead 100 ms with 25 ms replenishment is a tuning hypothesis for playback only. Timers wake the queue, never produce the tick. Use a tempo map with integer ticks and re-anchor on tempo changes. If BPM denotes quarter notes, beat duration is 60/BPM × 4/denominator. Verify reference behavior for non-quarter meters. Cancel future events on seek, stop or generation change. On underrun resynchronize to the next beat, log the miss and avoid note bursts. Never block live playing for export.


---

# 04 • Touch, layout and piano controls

## Layout rules

- Landscape first. Top rail contains Start or status, Grand, current sound with download state, master level and panic. Second compact rail holds sustain, transpose, metronome with tempo, record and a settings drawer. Put a small range strip over the keyboard. In performance mode collapse secondary settings and aim for at least 70% of usable height for keys. In portrait keep essential controls reachable, shorten labels and use fewer octaves or two rows.
- Matte charcoal, high-contrast text and real key shapes, subtle depth. Use a distinct pressed position and outline alongside color. Avoid decorative screens, hover dependencies, logos, unrelated dashboards and panel replicas. Support light and dark preference, reduced motion, visible focus, screen-reader names, keyboard control and zoom outside the keys. Use at least 44 CSS px for primary non-key targets. Account for safe-area insets, address bar resizing and split view.
- Base range 36 to 96 contains 36 white and 25 black keys. Default two-octave mode spans C3 through C5 inclusive when it fits. Choose one octave on narrow phones and three on wide screens if usable. Start at 44 CSS px preferred white-key width and allow adjustment. Offer a full-range overview, 1/2/3 octaves, custom width and height, dual row with separate anchors, drag-only range strip and previous/next octave. Clamp the view to reach both extremes. Keep keys stationary during playing. Range changes must release affected touches safely.
- Compute white rectangles at equal widths. Place black rectangles over C–D, D–E, F–G, G–A and A–B gaps, starting at 60% of white width and 62% of height. Clip partial edge keys consistently. Derive painting and hit testing from the same cached floating-point geometry. Test overlap, edges and both rows. Black wins only inside its actual rectangle. Recompute on viewport change outside note-on.
- Labels toggle off, scientific, flats or sharps and fixed-do solfège. Distinguish written key from transposed sounding pitch. Optional fullscreen must have an in-page equivalent and a clear exit. Keep Panic within reach across overlays.

## Gestures and expression

Use Pointer Events, capture and cached coordinates. Disable scrolling, selection, callout and touch zoom within the playing surface only. Use a single Touch Events fallback when needed, keyed by changedTouches identifiers and protected against synthetic mouse duplicates. Ignore extra mouse buttons. Start immediately on down. Use coordinates during capture, not event.target. Consume ordered coalesced moves when available. Release old token before new attack on boundary crossing. Interpolate traversed keys on fast glides within a row without crossing UI gaps. Keep per-pointer histories, including two touching the same key. Release when leaving the surface, re-arm safely on reentry with contact, and clean up on up, lost capture, cancel, blur and rotation. Do not infer a palm from finger size alone. Make optional palm rejection adjustable.

For typing use physical codes A W S E D F T G Y H U J K for 13 chromatic pitches starting at MIDI 60, Z/X for range, Space for momentary sustain and Escape for panic. Suppress repeat, never steal shortcuts in text inputs and release on blur. MIDI is opt-in in a secure context. Enumerate ports on request, react to disconnect and show an actionable unsupported or denied state. Avoid MIDI feedback and SysEx by default.

Manual fixed velocity starts at 96, adjustable 1 through 127. Position mode maps the normalized distance from top to bottom of the struck key to increasing strength. Estimated intensity and real pressure require separate proven capabilities, calibration and an explicit label. Constant 0.5 is insufficient evidence of a pressure sensor. Never wait for future move samples to attack. Preserve MIDI velocity directly unless remapping is selected. Candidate Soft, Medium and Hard use x^0.7, x and x^1.5 on normalized x, rounded into 1 through 127. Off uses fixed value. These are design choices to calibrate against the hardware. No pressure guess counts as mechanical key velocity.

## Controls to prove with audio

| Surface | Required behavior |
|---|---|
| Sound browser | Search by category and number, preview only on explicit action, show favorites, size, availability and certification. Confirm removal for active or take-dependent content. Keep missing items out of performance selection. |
| Master and parts | Smooth level to silence. Main, Dual and Split each retain volume, octave and reverb/chorus sends. Provide independent on/off for Dual and Split. Show the physical split point. |
| Pitch | Transpose ±12 semitones, center reset, A4 427.0–453.0 Hz with 440 default and approximately 0.2 Hz increments. Use the documented endpoints. Confirm intervening steps on device. Apply pitch changes to new strikes without breaking existing releases. |
| Sustain | Large momentary pedal, explicit latch with state, separate reference panel sustain setting and CC64. Panic clears every source. Test panel decay separately from pedal. |
| Effects | P1 includes reverb and chorus choices, depths, bypass, EQ and factory chain needed for 001. Keep user changes separate from certified factory state. Catalog reverb off is 16, chorus off is 8. Full type coverage in P2. |
| Rhythm | Start/stop, 11–280 BPM, meter numerator 0–60 (0 disables downbeat accent), denominator 2/4/8/16, subdivision, level, count-in, visual beat and tap tempo. Median of recent valid intervals, reset stale taps, clamp valid tempo. Verify at 11 BPM without fixed short timeouts. |
| Recovery | Distinct All Sound Off, return to grand, restore preferences and remove local data. No irreversible delete on Grand or panic. |

## Visual acceptance

Test landscape and portrait at CSS viewports 320×568, 390×844, 768×1024, 820×1180, 1024×1366 and a narrow split view. Test real zoom, varying device pixel ratios and safe areas. No clipped panic button, accidental page motion while playing, obscured keys, pointer discontinuity or invisible selected states. A 61-key full view is optional to use, mandatory to offer.


---

# 05 • Offline operation, recording and deployment

## Storage model

Use an installable manifest, icons, standalone layout, HTTPS service worker and a bootable HTML fallback. Cache immutable shell revisions and encoded content by hash. Store IndexedDB tables for schema, active pack pointers, installation journal, preferences, favorites, takes, event chunks and recovery markers. Keep substantive user data separate from replaceable caches. Never rely on an unverified ready flag.

1. Before install, validate a trusted manifest and rights allowlist. Bound bytes, count, channels, sample rate, duration and supported codecs. Restrict fetch origins and paths. Show real sizes. Check estimated free storage if available and request persistence where supported. Handle denial.
2. Stage assets in a version-specific cache. Verify each length and hash, mark only completed assets and resume missing files after interruptions. Reject corrupted bytes, unrecognized provider versions and incompatible schemas. Never expose an incomplete install.
3. Preflight decode and coverage, then flip the active pointer in a single database transaction. Cache and database are separate systems. Reconcile staging entries and dangling pointers at boot. Retain the last working version until no active playback or take pins it. Never delete user data to recover download space.
4. Cache the complete app including provider, worklet, fonts and required notices. Validate the offline route with a cold kill, network disabled and a new document. Recheck bytes on every launch before displaying Available offline. Recovery from eviction may require a new download. Explain that clearly. Distinguish online-only, downloading, installed, prepared, corrupted and missing.
5. Defer service worker upgrades during active voices, transport, export or unsaved takes. Offer update when idle. Migrate copy-first with a checkpoint. Support old clients until safe. Roll back the pointer and shell if integrity or boot checks fail. Test two tabs and prevent competing commits. No surprise reloads in performance.

## Recorder

Record events before routing or after routing with an explicit flag to avoid double transforms. Prefer input tokens plus settings snapshots, exact audio frame offsets with original rate, a stable serial for ties, tempo map, provider digests, time signature, pedal and control changes. Use an append-only memory queue and flush chunks asynchronously with durable checkpoints. Stop safely on quota errors and retain recoverable chunks. User actions include arm, count in, start, stop, name, save, list, pause, play, resume, delete with confirmation and backup export. Keep local until explicitly exported.

Playback reconstructs controller and note state at the cursor. Cancel scheduled sounds on pause. Restore remaining sample position where supported or disclose retrigger behavior. Do not fire stale notes on continue. Keep playback token space separate from live touches. Visual highlights follow the audio clock. Missing pack versions must offer repair, never silent substitution. Include a versioned lossless project export and reimport.

Export Standard MIDI File with explicit tempo and meter maps, correct bank/program offsets, velocity, pedals and deterministic note ordering. Handle overlapping identical pitches on independent channels where possible. Clearly warn about unrepresentable layers, FX, tuning or proprietary presets. MIDI preserves performance instructions, not the rendered timbre. Export WAV through an offline renderer where supported and permitted. Include natural tails, a documented clipping policy and cancelable size checks. Do not provide a sample extraction path. Validate headers and timing with an independent reader.

## Operational release

- Lock dependencies. Provide clean install, type check, lint, unit, render, browser, build, preview and archive scripts. Build on a clean worker. Use pinned test fixtures with permission. Keep CI offline from private materials. Gate public assets on explicit review, hashes and rights, and bundle demos separately from any release.
- Publish a private preview only when authorized. Verify HTTPS, correct MIME, same-origin worker scope, manifest icons, content security policy, permission policy, no third-party tracking, immutable caching for fingerprinted assets and revalidation for entry HTML and worker. Keep reference captures, internal registry, recordings, secrets and development providers out of the distribution.
- Rehearse an interrupted migration and rollback from revision B to A with an existing recording. Preserve access to compatible pack revisions and mark invalidated versions. Document how to stop a release, restore the shell, revoke future downloads and communicate the limits of offline revocation.
- A release dossier contains source revision, published file digests, rights review IDs, reference coverage, unresolved differences, exact-scope statement, device and output routes, latency percentiles and raw traces, offline proof, accessibility review, restore proof, reproduction commands, user guide, known limitations and decision owner. No external publication without authorization.


---

# 06 • Catalog, arranger and extensions

## Catalog rules

The numeric reference key is (kind, reference number). Preserve leading zeros for display. Do not conflate function numbers, MIDI bytes, local slots, style IDs and harmony/arpeggio numbers. Voice 000 is contextual one-touch selection and excluded from the 650. registry/voices.csv stores published MSB, LSB, one-based program and zero-based wire value. One star indicates automatic layering, two indicate arpeggiation. Both require setup beyond incoming program selection. Three stars indicate articulation. Test real behavior before claiming external selection. MIDI numbers are not assets or unique preset identities.

Use registry/items.csv as the queue for nonvoice coverage. Each row describes a target, not a delivered sound. Keep a separate authorized label and versioned evidence record for every item. The groupings distinguish 001–257 plus 283 panel, kits 258–282, 284–303 arpeggio and 304–650 XGlite. Reconcile after any Data List update. Keep kit note maps and mute groups with the preset. Import only authorized source data and audit dimensions, names and mappings independently. A preset with required layers, patterns or effects remains incomplete until those dependencies pass.

## Incremental delivery

- Start P2 with the 001–037 keyboard family, then organs, guitars, basses, strings, brass, woodwinds, world instruments, synths and percussion. Provide distinct envelopes, samples, zones, release and velocity behavior. Restore factory inserts on change. Implement all 12 articulation-marked sounds. Test pedal routing for sustain, arpeggio hold, combined hold and articulation.
- Cover 41 DSP types, 15 reverbs, 7 chorus types and 5 EQ settings. Check clean bypass, stereo routing, preset recall, tail length and level. Do not count off positions as extra effects. Exercise harmony 001–026 separately from arpeggio 027–178. Check key velocity versus original pattern velocity, hold and quantization. A preset selecting an arpeggio is distinct from the pattern.
- Produce atomic catalog work from plan/catalog-batches.csv. Complete each numbered item independently using prompts/CATALOG.md. A gate requires all its batches. Never release a batch by sampling only one representative. No voice pack bulk download on first use.

## Arranger state machine

Use the same transport, tempo and voice budget as the piano. States are idle, sync-armed, intro, main A, main B, fill, ending and stopped. Represent a pending transition by destination, quantization boundary and generation. Start immediately or arm a chord trigger. Queue section switches on the verified boundary. When ending, release accompaniment without killing held live piano. Stop or panic must cancel every future event.

- Interpret notes on the accompaniment side before pitch shift. Implement Smart Chord using selected key signature and root. Implement Multi Finger using a checked chord dictionary, finger shortcuts, inversions, ambiguous transitions and explicit no-chord handling. Test each supported chord in all 12 keys and at split boundaries against the manual and actual results. Avoid arbitrary debounce on the live part.
- Each of 260 styles needs authorized section patterns, meter, tempo, bass, drums, voicings, transposition rules, mix, fills and endings. Styles 090 and 252–260 lack a standalone rhythm. Verify silence with accompaniment off and a valid chord trigger with it on. Add 10 external style slots and validate supported SFF import and conflict handling. Unimplemented formats remain listed gaps.
- Reproduce 50 progressions with correct measures and chord changes, 200 music setups, one-touch selection and 10 registration memories. Store versioned snapshots, apply freeze masks for style, voice and transpose and test unavailable dependencies. Duo provides independent volumes, octaves, split 66 by default and balanced/separated outputs.
- Require all 125 authorized arrangements, including demos 001–003 and tutor material 116–125. Support SMF 0/1 playback, guide, tempo follow, left/right channels, phrase practice, A–B, listening, timing, waiting, stepwise lessons and rhythm/touch feedback. Compare scores and state transitions with reference trials.
- Match at least five local user song slots, two tracks and approximately 10,000 notes per reference capacity target. Verify track mute, overwrite protection, overdub alignment and local project recovery. Document any proprietary file interoperability gap separately.
- Include input levels, melody suppression and pan, optional USB/MIDI routes, local control, external clock, initial send, file transfer, demo grouping and idle shutdown. Avoid audio feedback, require explicit input permission and mute monitoring by default. Document any behavioral difference from factory loopback. Provide audio-file alternatives where possible without claiming equivalent hardware.

## Software additions after parity

Add 88-key A0–C8, scale overlays, chord identification, interactive notation and falling notes, practice speed and hand isolation. Add opt-in raga and tonic practice, configurable cents, harmonium, tanpura, veena, tabla and mridangam with performer permission and musician review. Later allow custom packs, local backing audio, loop composition, user presets, mixing and optional sync. Keep these namespaces out of reference numbering. No account requirement for local practice.


---

# 07 • Reference ledger

Checked for this package on 2026-12-12. Recheck the model and revision before implementing. The shared manuals also cover other devices. Use PSR-E383 values, not the 76-key model. Targets, proposed UI choices, benchmark thresholds and internal test protocols are engineering decisions.

| ID | Primary material | Use |
|---|---|---|
| S1 | [Yamaha specifications](https://usa.yamaha.com/musical-instruments/keyboards/products/portable-keyboards/psr-e383/specs.html) | Key count, AWM stereo, maximum 48, catalog sizes, functions, USB format and ranges |
| S2 | [Yamaha Data List A0](https://data.yamaha.com/files/download/other_assets/1/2293841/PSR-E383_DL_EnFrEsDeZhRu_A0_web.pdf) | pp. 3–9 numeric voices and markers, 10–15 drums, 16–17 styles, 18 progressions, 21 setups, 22–23 songs, 24–26 patterns, 27–32 effects, 33–34 MIDI |
| S3 | [Reference Manual B0](https://ca.yamaha.com/files/download/other_assets/3/2291233/PSR-E383_reference_manual_En_B0_web.pdf) | Playing and mode behavior, pp. 60–65 functions, pp. 66 onward backup and troubleshooting |
| S4 | [Owner's Manual C0](https://data.yamaha.com/files/download/other_assets/9/2289099/PSR-E383_OM_En_C0.pdf) | Quick controls, functions and model specification tables |
| S5 | [Yamaha Canada](https://ca.yamaha.com/en/musical-instruments/keyboards/products/portable-keyboards/psr-e383/) | Articulation, effects and playing features |
| S6 | [Yamaha US proprietary rights notice](https://usa.yamaha.com/about_yamaha/proprietary_rights_notice/index.html) | Manufacturer's restrictions on copying programmed content. Obtain project-specific clearance. |
| S7 | [FreePats piano listings](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) | Candidate versions, source formats, attribution and advertised sizes. Verify downloaded archives separately. |
| S8 | [Web Audio specification](https://www.w3.org/TR/webaudio/) and [MDN practices](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices) | Audio clock, nodes, activation and scheduling |
| S9 | [Context states](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state) and [base latency](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency) | Interruption and partial timing diagnostics |
| S10 | [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API), [pressure](https://developer.mozilla.org/en-US/docs/Web/API/PointerEvent/pressure), [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) | Optional APIs, permissions and capability checks |
| S11 | [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/) | Quota, persistence and eviction risk |

Numeric rows were transcribed or parsed from the source tables. They have structural checks, not a complete independent hardware audit. The pack does not reproduce the manual or supply a catalog of approved marketing names. Blank approvals, device results and audio evidence are intentionally unknown.


---

# Test and release protocol

Run from the pack root. Values below are proposed product acceptance targets, never measurements of an actual tablet. Record results by build, provider, pack hash, profile, device, OS, browser, display refresh, route, installation mode, sample rate and test date. No tests of a built instrument have been performed in this planning bundle.

## Test inputs

- qa/probes.csv is a compact dry/factory comparison grid. Each row begins after an independent reset. Select voice 001, initialize every effect, start capture at frame zero, apply pedal at time zero when requested and play at attack_ms. Release after hold_ms. Lift pedal at pedal_up_ms when specified. Keep full tails and equal length on both sides.
- Run python3 tools/probes.py --full to create eight CSV partitions covering all 61 × 127 × 2 × 2 × 2 combinations. These are isolated stimuli, not proof of coverage for interactions. Add boundary, sequence and held-out cases from the sound spec. Reject a report with missing IDs or missing required reruns.
- Five included SMF type 0 files use channel 1, 120 BPM and 500 ticks per quarter. Select the intended preset before playing. No bank or reset messages are embedded. scale.mid checks all pitches, repeat.mid checks rapid restrikes, chord.mid starts ten notes at once, pedal.mid tests CC64 and repeated pitches, capacity.mid reaches 49 overlapping notes. Use conservative monitor volume. Record timing from the engine as MIDI transports may add jitter. These clips are unsuitable as the sole reference test.
- Use python3 tools/pcm_compare.py reference.wav candidate.wav only after authenticated capture and alignment per specs/02-sound.md. Exit 0 means equal nonempty PCM for this pair only. Any nonzero exit blocks acceptance. Retain output JSON, source and rendered WAV hashes, versions and provenance privately. The tool compares audio samples and ignores unrelated container metadata.

## Physical measurements

1. Select an exact model and route. Test Safari in a tab and installed mode separately. Test built-in speakers, a wired route and Bluetooth separately where available. Repeat on Android tablet, Windows touch and a phone. Record mute switch, device volume, sample rate, audio buffer preferences, heat and power mode. Start with an unlocked warmed pack. Measure cold start separately.
2. Measure touch-to-sound with a contact sensor or independently detectable mechanical tap and simultaneous electrical output or calibrated microphone on a two-channel recorder. Confirm the sensor marks first glass contact. Isolate mechanical noise. Document mic distance, acquisition offset and calibration uncertainty. Do not silently subtract genuine instrument attack. Use one fixed onset criterion above measured noise for all trials, inspect borderline waveforms and report the criterion. Use actual frame difference × 1000 / recorder rate. Browser timestamps, baseLatency and scheduled start are different measures.
3. Capture at least 100 warm attacks per declared route across low, middle and high keys. Keep misses in the report. Sort successful trials and select nearest-rank percentiles, reporting p50, p95, p99, max and missed attacks. Publish raw data. Repeat after a 30-minute heavy session. Verify real player feel with chords, fast repeated notes, quiet releases and sustained changes. Use at least two players for acceptance and retain critical defects.
4. Record handler entry to dispatch separately with a bounded monotonic trace. Target p95 under 5 ms. Target measured warm contact-to-audible p95 under 20 ms on each qualified low-latency route. A route missing the target stays limited. Report Bluetooth separately and explain the tradeoff. A launch requires at least one physically qualified standalone iPad on built-in or wired output. Other advertised combinations require their own results.
5. Proposed profile rules: standard requires 48 simultaneous single-part notes, zero missing expected attacks or stuck voices, no audible glitch and roughly 60 fps on a modern display (target at least 55 median fps on a 60 Hz screen). Higher profiles may enable 64 or 128 after tests. Limited may reduce concurrent notes or visual work with an explicit indicator. Do not change sound content to earn a pass. No stable core playback means unsupported. Untested is distinct.
6. Use a 30-minute stress sequence alternating chord bursts, release storms, layer switches, pedal holds and opening settings. Include 1,000 repeated attacks and 50 interruption/resume cycles. Compare memory after warmup and idle in at least three equal cycles. Fail monotonic retained voice or buffer growth, crashes or reloads. Confirm all voices and scheduled handles clear after tails. Record absolute memory and offline launch distributions. Establish a budget per known hardware profile before certification.

## Required regression cases

| ID | Tickets | Procedure and expected evidence |
|---|---|---|
| Q01 | E02 E05 C01 | Render every key at three tunings and negative, zero and positive shift. Calibrated test signal within 1 cent of expected. Reference preset evaluated against its own tuning. |
| Q02 | K01 K02 K05 | Tap black overlap, white below, edge crops and two rows. Trace agrees with geometry under resize. No duplicate touch and mouse attacks. |
| Q03 | E07 K02 K06 | Hold two fingers on one pitch, trill, slide in opposite directions, release one. Ownership and actual waveform reflect surviving strikes. |
| Q04 | E06 E07 E08 | Cross 48 notes, pedal through repeated attacks and release. Exactly the chosen victim fades. Cancel, hide, disconnect and panic leave no pending sound. |
| Q05 | K07 K08 C02 | Combine typing, touch and MIDI with identical notes across a split. Change layer while held. Only correct tokens release. Test CC64 values 63 and 64. |
| Q06 | C03 C04 E09 | Switch while playing, bypass effects, abort a new pack, check levels and output. No click, clipping, wrong preset or half-committed switch. |
| Q07 | C05 C06 | Offline render 10 minutes at each tempo extreme and mixed meters. Assert scheduled onset within one sample of analytic frame for deterministic click fixture. Record real-device jitter separately under UI stalls. |
| Q08 | O01 O02 O03 O04 O05 O06 | Cut network mid-pack, corrupt bytes, deny quota, kill app, update while playing, reopen offline. Recover the last valid version or show repair with preserved takes. |
| Q09 | T01 T02 T03 T04 T05 | Reopen a take with pedal, settings and tempo changes. Parse MIDI independently and inspect WAV. Check pause, project restore and failed export. |
| Q10 | R01 V08 A16 | Run strict identity corpus and altered fixtures. Swapped channel, missing grant, absent approval, approximate provider and stale digest each fail release. |
| Q11 | R02 R03 K04 K09 | Complete device procedure above. Archive thermal, route, listener and accessibility findings. A desktop emulation cannot pass this case. |
| Q12 | R04 R05 R06 | Reproduce release build from clean checkout. Exercise rollback with persisted content. Check release hash and exact scope match sign-off. |
| Q13 | V02 V03 V04 V05 V06 V07 V09 | Complete item evidence per batch. Verify program indexing, controller reset, kit keys, choke, articulation, pedal, patterns, effects, MIDI restrictions and every authorized voice. |
| Q14 | A01 A02 A03 A04 A05 A06 A07 A08 | Run chord, transition, unsupported style, duo routing and snapshot freeze matrices. Validate each progression and setup. |
| Q15 | A09 A10 A11 A12 A13 A14 A15 A17 | Compare full authorized song timelines and audio. Exercise tutor progression, track capacity, I/O route safety, idle behavior and lossless backup. |

## Stop conditions

Block certification on any unavailable rights, substituted content, missing reference data, unresolved high-impact audible defect, unreliable release, data loss, performance failure on a claimed qualified route or missing evidence. Log an owner, failing input and next test for each gap. After a fix, rerun its direct tests and downstream evidence. Keep certification scope narrower than unsupported claims.


---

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
