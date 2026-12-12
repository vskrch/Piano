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
