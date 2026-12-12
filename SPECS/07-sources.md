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
