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
