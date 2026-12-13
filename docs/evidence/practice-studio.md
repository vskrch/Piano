# Piano61 practice studio verification

Measured on macOS 26.3 with Node 26.11.1 and headless desktop Chrome and WebKit against Vite preview.

| Pass | Finding and change | Measurement |
| --- | --- | --- |
| Baseline | Existing unit scorecard and desktop flows passed. Local audio analysis ran on the main thread. The YouTube route depended on Vite preview middleware. | 67 unit tests and 8 browser tests. The original active grand samples used 422.1 MB encoded. |
| Sound and learning | Bundled an attributed stereo Salamander pack with four velocity layers and shorter, faded tails. Corrected the original C4 sample mapping, which used MIDI 59 as the root. Added continuing lessons and automatic target framing. | 42.0 MB encoded across 199 assets, about 90% smaller than the original active fetch. Decoded PCM is 84.0 MB before Web Audio copies. All 7,747 key/velocity pairs resolve and sample hashes match. |
| Song Lab | Moved analysis to a cancellable worker. Replaced the preview downloader with a YouTube reference paired with local audio. Benchmarked Basic Pitch against sampled notes, a repeat, a triad and a deliberate octave. Tuned onset and overtone handling for the practice map. | All 13 expected note events recovered with no extra events on this fixture. All ten step onsets within 50 ms. A separate 153-step recording mapped in about 5.0 s. |
| Release checks | Started browser tests on a dedicated preview port to ensure the production WASM policy applies. A real origin shutdown exposed a missing manifest route and a static cache mismatch in Chrome when the origin sent `Vary: Origin`. Verified MP3 import, a full beginner lesson, later acts, cancellation, and offline grand, manifest and AI reuse. | 69 unit tests and the 11-test browser suite in Chrome and WebKit. Unit scorecard 25/25. 87.30% line coverage. Zero axe findings across the three studio modes. |

In a separate Chrome run, the packaged grand reached Ready in 509 ms on loopback. A 75-strike run reported a 0.10 ms p95 for the instrumented note-on handler. The test MP3 mapped in 788 ms. These measurements exclude device contact-to-output latency. The main JS and CSS bundles are 79.76 kB and 2.89 kB Brotli respectively. Preview LCP was 88–96 ms and CLS was 0. The AI bundle, weights and WASM load when the first file is analyzed.

## Reproduce

```sh
npm run check:full
PW_CHANNEL=chrome npm run test:browser
npx playwright test --browser webkit
python3 tools/plan.py check
```

Regenerate the bundled compact derivative with `python3 -B scripts/make_practice_grand.py` from the existing local S05 pack using FFmpeg. With the original pack installed, switch presets in Settings to compare in the same browser.

The event benchmark uses bundled C5 samples and a controlled MP3. It does not establish accuracy on commercial mixes or subjective parity with a production piano. The physics, listening, rights and hardware gates for Yamaha voice 001 and physical iPad qualification remain open. The standard YouTube API does not provide the download or audio isolation permissions this workflow would require. [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies/)
