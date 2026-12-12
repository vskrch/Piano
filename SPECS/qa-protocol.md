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
