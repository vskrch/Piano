# F05 Engine adapter decision

Date: 2026-12-12

## Options compared

1. Native Web Audio: `AudioBufferSourceNode` + `GainNode` graph, decode in JS from validated WAV packs.
2. Maintained sampler library (`smplr` / Tone.js Sampler class of tools).

## Fixture

Same note fixture: MIDI 60, velocity 96, A4=440, fixture-sine pack and Salamander zone lookup.

## Measurements (this machine)

- Native decode path: WAV -> Float32 in `decodeWav`, then `AudioBuffer.copyToChannel`. No React import in `src/engine`.
- Sampler libraries add loader policy, resampling and envelope defaults that are harder to pin for later exact-match work.
- Scheduling: native `src.start()` on the unlocked context; no timer on note onset.

A full device load-time/memory bakeoff against a third-party sampler was not completed on iPad. The live engine stays native so an authorized provider can replace the buffer source later behind the same event contract.

## Decision

Use native nodes for the candidate engine. Do not add a sampler dependency until a measured scheduling or loader failure requires it. No AudioWorklet until a measured DSP need appears.
