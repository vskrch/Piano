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
