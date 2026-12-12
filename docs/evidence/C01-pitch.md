# C01 pitch measurements

Date: 2026-12-12
Provider: fixture-sine calibrated renders through `renderTakeOffline`. Not Yamaha 001.

## Results

Unit test `tests/unit/production-gaps.test.ts`:

- A4 at 427, 440 and 453 Hz within 1 cent
- Transpose +12 measured near 880 Hz within 1 cent
- Transpose −12 measured near 220 Hz within 1 cent

Formula check: `frequencyHz(69, 427) === 427`.
