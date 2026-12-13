# Piano61 playability audit

## Why songs sounded wrong

I ran the local 80-second MP3 through the browser worker and compared the output of the AI detector with the practice arrangements. The detector produced 430 notes. These counts measure what the app did with its own detections. No musician-annotated score was available for this recording.

| Problem | Before | After |
| --- | --- | --- |
| Lead pitch | Six of 25 isolated sine pitches came back a semitone low, including C4 | All 25 pass after interpolating the spectrum at each requested frequency |
| Easy expression | All 202 lead notes used velocity 90 | Velocity follows relative harmonic strength |
| Full playback | 424 strikes. Only 178 of 430 detections matched pitch, start, duration and velocity together | All 430 match in the playback plan, measured relative to its first onset |
| Full export | At most three pitches per group, shared duration and velocity | Each detected strike has its own timing and velocity before MIDI tick conversion |

The pitch issue was in the mixed-song tracker in `src/learn/leadTrack.ts`. It could give adjacent pitches the same peak. It does not change the tuning of manually played keys. Full now keeps individual strikes in `makePracticeMap`. The coach still groups nearby attacks into playable prompts. The plan and MIDI export use the individual strikes.

## Full-length recording checks

The previous 150-second limit discarded more than half of the longer upload. Song Lab now accepts up to 10 minutes and 100 MB, processes predictions in overlapping batches, and timestamps model frames from their input sample positions. An early change to the model stride added a false octave to a sampled chord. Restoring the original stride and anchoring each window to the sample clock fixed the regression. The figures below are from the final run.

| Local recording | Decoded length | AI analysis | Detected strikes | Full plan matches | Outside C2–C7 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nidhare Kala | 321.9 s | 24.0 s | 1,157 | 1,157 | 94 |
| Neeti Mullai | 80.1 s | 6.0 s | 430 | 430 | 0 |

Comparison uses the ordered MIDI pitch, start relative to first onset, duration and velocity at the default tempo, rounded to milliseconds. Out-of-range notes retain their register for sound and MIDI. The keyboard suggests playable octaves. This compares the plan with cleaned model detections. It cannot establish pitch accuracy against a human score or waveform identity with the MP3.

In Chrome with a 1024 × 768 emulated touch viewport, 30 taps triggered 30 attack sources. Handler p95 measured 0.20 ms, excluding device audio latency. The browser suite also checked a three-finger chord, touch cancellation and the bottom of a black key. For the long recording, the Original player paused on switching to Play Keys, the first 3.4 seconds triggered 10 piano attacks, and MIDI export produced 10,092 bytes. The recorded test did not audition the entire arrangement.

## Transcription review

Spotify Basic Pitch detects polyphonic notes locally. A separate harmonic tracker estimates the melody on mixes with large pitch jumps. It previously reported the same confidence for every note. It now measures repetition in the waveform at the candidate pitch period. This rejects broadband noise in the percussion test but can also drop notes masked by accompaniment. Chord names require a matching set of pitches sounding together.

| Recording | Easy steps | Detector disagreement | Weak evidence in Easy | Full steps flagged for pitch or reach |
| --- | ---: | ---: | ---: | ---: |
| Nidhare Kala | 608 | 81 | 47 | 228 of 907 |
| Neeti Mullai | 137 | 20 | 34 | 88 of 304 |

These are review prompts, not measured errors. Chrome playback plans matched all 722 and 162 Medium strikes respectively. The generated eight-score benchmark measured Easy note F1 of 1.000 for solo piano, 0.993 with accompaniment and 0.996 for vocal-like tones ignoring octave. Those fixtures used the note detector route. A separate controlled test exercises the lead selection route with synthesized audio and simulated detections.

## Playing and learning

- A cold tap produced no sample but could count as a correct answer. Learn Steps now starts loading immediately. A cold key shows its name and starts loading. Wait for Ready to play. The app discards early strikes.
- Position mode gave different loudness at the same screen height because black keys are shorter. Touch now starts at fixed velocity 96. Position mode remains available. MIDI preserves the player's velocity.
- Listen and Play in time ignored Loop. Both now repeat the selected passage. Changing speed restarts the passage so the display and audio follow the same tempo.
- Stop could lose a scheduled voice after its future release was booked. The engine retains it for cancellation. Count-in and metronome clicks can be stopped separately. Panic cancels both. The scheduler no longer saves an ever-growing click history.
- External MIDI originally bypassed recording and key highlights. The Chrome test sends a simulated note, pedal and release, then checks the saved take in IndexedDB. Disconnect cleanup targets the affected input. Replay now clears highlights for touch releases that carry only a token.

## Remaining limits

1. The reference target is PSR-E383 voice 001. The default development pack is Salamander Grand with 21 sampled roots and four attack layers. The authorized implementation, reference PCM comparison and physical device qualification remain blocked. The audio checks measure the development instrument.
2. Song Lab still estimates a single lead from a mixed recording. Its separate lead tracker searches G3 through G5. It can follow accompaniment, miss ornaments or confuse repeated notes. Easy and Medium simplify the result. Full may include more notes than a beginner can play. Validate against musician-marked passages before claiming song accuracy.
3. The browser still decodes the whole accepted file before analysis. This can put memory pressure on tablets. An unusually long uninterrupted note crossing a batch boundary may be shortened beyond the 12-second release context.
4. Recorded-take replay dispatches due events on a 16 ms interval. A busy main thread can delay attacks. Lesson playback uses audio-clock scheduling. Device output latency and physical touch response need hardware measurements.
5. Chrome simulation does not establish iPad Safari, USB or Bluetooth behavior. Acoustic speaker matching and real playing feel remain unverified. No production deployment was performed.
