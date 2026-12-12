# 05 • Offline operation, recording and deployment

## Storage model

Use an installable manifest, icons, standalone layout, HTTPS service worker and a bootable HTML fallback. Cache immutable shell revisions and encoded content by hash. Store IndexedDB tables for schema, active pack pointers, installation journal, preferences, favorites, takes, event chunks and recovery markers. Keep substantive user data separate from replaceable caches. Never rely on an unverified ready flag.

1. Before install, validate a trusted manifest and rights allowlist. Bound bytes, count, channels, sample rate, duration and supported codecs. Restrict fetch origins and paths. Show real sizes. Check estimated free storage if available and request persistence where supported. Handle denial.
2. Stage assets in a version-specific cache. Verify each length and hash, mark only completed assets and resume missing files after interruptions. Reject corrupted bytes, unrecognized provider versions and incompatible schemas. Never expose an incomplete install.
3. Preflight decode and coverage, then flip the active pointer in a single database transaction. Cache and database are separate systems. Reconcile staging entries and dangling pointers at boot. Retain the last working version until no active playback or take pins it. Never delete user data to recover download space.
4. Cache the complete app including provider, worklet, fonts and required notices. Validate the offline route with a cold kill, network disabled and a new document. Recheck bytes on every launch before displaying Available offline. Recovery from eviction may require a new download. Explain that clearly. Distinguish online-only, downloading, installed, prepared, corrupted and missing.
5. Defer service worker upgrades during active voices, transport, export or unsaved takes. Offer update when idle. Migrate copy-first with a checkpoint. Support old clients until safe. Roll back the pointer and shell if integrity or boot checks fail. Test two tabs and prevent competing commits. No surprise reloads in performance.

## Recorder

Record events before routing or after routing with an explicit flag to avoid double transforms. Prefer input tokens plus settings snapshots, exact audio frame offsets with original rate, a stable serial for ties, tempo map, provider digests, time signature, pedal and control changes. Use an append-only memory queue and flush chunks asynchronously with durable checkpoints. Stop safely on quota errors and retain recoverable chunks. User actions include arm, count in, start, stop, name, save, list, pause, play, resume, delete with confirmation and backup export. Keep local until explicitly exported.

Playback reconstructs controller and note state at the cursor. Cancel scheduled sounds on pause. Restore remaining sample position where supported or disclose retrigger behavior. Do not fire stale notes on continue. Keep playback token space separate from live touches. Visual highlights follow the audio clock. Missing pack versions must offer repair, never silent substitution. Include a versioned lossless project export and reimport.

Export Standard MIDI File with explicit tempo and meter maps, correct bank/program offsets, velocity, pedals and deterministic note ordering. Handle overlapping identical pitches on independent channels where possible. Clearly warn about unrepresentable layers, FX, tuning or proprietary presets. MIDI preserves performance instructions, not the rendered timbre. Export WAV through an offline renderer where supported and permitted. Include natural tails, a documented clipping policy and cancelable size checks. Do not provide a sample extraction path. Validate headers and timing with an independent reader.

## Operational release

- Lock dependencies. Provide clean install, type check, lint, unit, render, browser, build, preview and archive scripts. Build on a clean worker. Use pinned test fixtures with permission. Keep CI offline from private materials. Gate public assets on explicit review, hashes and rights, and bundle demos separately from any release.
- Publish a private preview only when authorized. Verify HTTPS, correct MIME, same-origin worker scope, manifest icons, content security policy, permission policy, no third-party tracking, immutable caching for fingerprinted assets and revalidation for entry HTML and worker. Keep reference captures, internal registry, recordings, secrets and development providers out of the distribution.
- Rehearse an interrupted migration and rollback from revision B to A with an existing recording. Preserve access to compatible pack revisions and mark invalidated versions. Document how to stop a release, restore the shell, revoke future downloads and communicate the limits of offline revocation.
- A release dossier contains source revision, published file digests, rights review IDs, reference coverage, unresolved differences, exact-scope statement, device and output routes, latency percentiles and raw traces, offline proof, accessibility review, restore proof, reproduction commands, user guide, known limitations and decision owner. No external publication without authorization.


---
