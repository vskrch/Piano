# Song Lab melody accuracy, 2026-12-13

The target is **over 95% note F1 in each repertoire**. Count a match once, with the same MIDI key and onset within 50 ms. Use original strikes for private references so the keyboard display cannot fold an octave error into a match. Extra strikes reduce precision and missed ones reduce recall. This follows the onset-only convention in [mir_eval](https://github.com/mir-evaluation/mir_eval/blob/main/mir_eval/transcription.py). Duration, tone quality and musical interpretation require separate checks.

## Controlled recordings

Run `npm run check:songs`. The [original benchmark](songlab-benchmark.json) includes eight synthetic vocal mixes with sampled piano accompaniment. Use each row's `vocalPracticeExactF1` for exact pitch. S11 allows octave errors. The new ornamented benchmark checks five short synthetic phrases with slides, drones, chords, uneven intervals and repeated notes. The eight mixes averaged **82.9% exact-key onset F1**, up from 79.8% before gap recovery and attack-ramp onsets. The five short phrases scored **100%** each. Each of those five tests now requires a vocal detection and F1 over 95%. They do not establish performance on commercial mixes.

## Carnatic pitch diagnostic at fixed A4

I used the [Saraga-Carnatic-Melody-Synth dataset](https://zenodo.org/records/5553925) by Genís Plaja-Roglans and colleagues (2021, CC BY 4.0). Its [analysis and synthesis method](https://doi.org/10.5334/tismir.137) supplies continuous vocal frequency references. A piano score would require separate decisions about the intended notes in a glide.

I selected the first WAV over 1 MB in archive order for each artist in the test split. I decoded each excerpt to mono at 22,050 Hz and ran the shipped models on WebAssembly. For every positive frequency in the reference CSV, I compared the nearest 10 ms pitch estimate and the active Easy piano key, separately, within 50 cents of the reference. A missing estimate counts as a miss. The piano comparison uses A4 at 440 Hz after reversing any practice octave shift. All five excerpts selected the voice path.

| Excerpt | Voiced reference frames | Raw pitch matches | Piano key matches |
|---|---:|---:|---:|
| Ganamuda_Panam_41 | 4,889 | 4,170 | 3,154 |
| Ragam_Tanam_Pallavi_144 | 8,669 | 7,725 | 2,994 |
| Dharini_Telusukonti_16 | 9,176 | 7,565 | 4,305 |
| Tulasi_Bilva_3 | 9,276 | 8,255 | 4,702 |
| Mati_Matiki_33 | 9,210 | 8,051 | 3,823 |
| Total | 41,220 | 35,766 (86.8%) | 18,978 (46.0%) |

These are voiced-frame recall measurements. They do not penalize extra notes during silence. The raw tracker follows continuous pitch. The piano version shifts the recording toward concert tuning, rounds pitches to keys and simplifies short ornaments. In a separate diagnostic, adding back each estimated tuning offset raised piano frame agreement to 60.2%. This isolates part of the discrepancy without changing playback. The final long-slide adjustment left the five key-match counts unchanged.

## Recording tuning and Expressive melody

For the second pass, Song Lab used the estimated tuning for each recording and decoded a second melody from the same pitch track. Expressive chooses a sequence of keys that follows the pitch contour while keeping each sung note at least 90 ms long. It can make practice harder. Easy remains the default.

The second set uses the next qualifying excerpt in archive order from each of the same five test artists. These were separate excerpts, with the same singers. The metric is the share of voiced reference frames within 50 cents of the selected key, including tuning and reversing the Easy octave shift.

| Excerpts | Voiced frames | Easy | Expressive | Easy / Expressive strikes |
|---|---:|---:|---:|---:|
| First five | 41,220 | 24,810 (60.2%) | 26,348 (63.9%) | 403 / 601 |
| Next five | 39,325 | 23,857 (60.7%) | 25,364 (64.5%) | 422 / 598 |

The second set contains Thiruveragane_Saveri_Varnam_7, Ragam_Tanam_Pallavi_50, Dharini_Telusukonti_56, Idhu_Thaano_Thillai_Sthalam_7 and Aaniraimekkani_8. These frame scores do not measure note onset F1 or the correctness of Sa.

The Sa estimator returned uncertain on all ten excerpts, so Sargam used the key fallback. On controlled input the spectral detector identified 48 tonic and fifth pairs and abstained on 144 chord controls. These tests establish the detector's behavior on isolated drones. They leave its usefulness in dense mixes unproven.

## Private musician reference check

Place matching `song.wav` and `song.json` files under `private/song-references/`. Use rights-cleared mono 16-bit PCM WAV at 22,050 Hz, up to five minutes per file. Each JSON object must have a nonempty `style` and a `notes` array of original MIDI key and onset milliseconds, ordered by onset. For example, `{"style":"Carnatic","notes":[[60,300],[62,800]]}` illustrates the format only.

Run `PIANO_REFERENCE_BENCH=1 npm run check:songs`. The test pools note matches within each style and requires over 95% exact-key onset F1 for each supplied style. A synthetic file checked the scorer. No musician-marked film song pairs were available. The [Hindustani transcription corpus](https://zenodo.org/records/7424861) supplies symbolic transcriptions without individual onset times in the files examined, so it cannot be scored directly with this test.

## Limits and next comparison

The four local film recordings lack independent piano annotations. Their timing checks cannot measure pitch accuracy. The [CompMusic collections](https://compmusic.upf.edu/datasets) provide repertoire-specific material for Carnatic and Hindustani evaluation. For Telugu film songs, Bollywood, Hindustani, Carnatic and Indo-Western arrangements, compare against independently transcribed, rights-cleared passages with held-out singers and songs. Mark vocal rests, instrumental lead changes, and which ornaments to play. Report per-style results before claiming broad support above the target.

Two approaches worth comparing with the current models are a repertoire-trained pitch tracker from the [Carnatic study](https://doi.org/10.5334/tismir.137) and a note-boundary model such as [ROSVOT](https://aclanthology.org/2024.acl-long.526/) (2024). Evaluate both against the same references, check redistribution rights, and measure offline browser cost before shipping new weights.
