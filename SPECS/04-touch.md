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
