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
