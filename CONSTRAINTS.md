# Constraints

Last reviewed: 2026-12-12 by @venkatasai

## Floor (always enforced, blocking on every change)

- No new suppression comments: `@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `biome-ignore`, `# noqa`, `# type: ignore`, `istanbul ignore`, `v8 ignore`, `nosemgrep`, `gitleaks:allow`, `Stryker disable`
- No unimplemented stubs: `throw new Error("Not implemented")`, empty `catch {}`, `TODO` placeholders
- No skipped or deleted tests, and no removed assertions from existing tests without a reason in the commit message
- No secrets in source (always redacted in tool output)
- This file does not get weakened to make a change pass

## Enforced with numbers

Rollout policy (Q2): Floor, Types, Secrets, and Architecture **block immediately**; newly adopted Coverage, Dependency Security, Performance, and Accessibility gates **warn during the 2-week rollout window** (`check:task`, through `2026-12-26`) and **block in full verification** (`check:full`, release/Pages). CI runs the fast gate, coverage, build, PWA, size-limit and the private-fixture check; browser, audio, a11y and perf run locally or in the release job. Task-end budget: `<= 90s` (`check:fast` runs in `< 3s`).

| Dimension | Rule | Why | Checked by | Runs at |
|-----------|------|-----|------------|---------|
| Floor | Zero floor violations on diff | Prevents agents from silencing checks, skipping tests, or weakening bars | `node scripts/floor-guard.mjs` | every edit (`check:fast`) |
| Types | Zero TypeScript errors | Catches contract drift before runtime | `tsc --noEmit` | every edit (`check:fast`) |
| Secrets | Zero secrets in tracked/untracked source | Prevents credential leaks into git or logs (`--redact` mandatory) | `gitleaks dir . --config .gitleaks.toml --redact --no-banner` | every edit (`check:fast`) |
| Architecture | Zero dependency boundary or circular violations (`src/engine` & `src/learn` React-free; no `private/` imports) | Preserves AGENTS.md real-time engine & privacy boundaries | `npm run check:arch` | every edit (`check:fast`), CI |
| Coverage (new code) | Changed `src/**/*.ts` executable lines >= 90% covered | High enough to require tests on new logic without blocking UI markup | `npm run check:coverage` | task end (`check:task`), CI (`check:full`) |
| Security: deps | Zero known vulnerabilities in `package-lock.json` | External OSV vulnerability database check | `osv-scanner scan source --lockfile=package-lock.json` | local `check:full`, release |
| Accessibility | Zero `critical` or `serious` WCAG 2.1 AA violations across First-run, Play, Learn Steps, and Song Lab | External axe-core WCAG standard (moderate/minor tracked separately) | `npm run check:a11y` | local `check:full`, release |
| PWA shell | Manifest, 192/512 icons, and a service worker scoped to the deployment base; offline shell reload works at `/Piano/` | Installable on GitHub Pages and usable offline | `npm run check:pwa`, `PW_CHANNEL=chrome npm run check:pages` | every Pages build; task end |
| Performance: bundle | Main JS <= 90 kB brotli, Main CSS <= 3.5 kB brotli | Prevents accidental bloat on offline/iPad startup | `npx size-limit` | CI, local `check:full` |
| Performance: page | LCP <= 2500 ms, CLS <= 0.1 on desktop preview | Core Web Vitals "good" thresholds; zero boot layout shift | `npm run check:perf` | local `check:full`, release |
| Performance: audio input | Live key handler p95 < 5 ms; zero layout reads on pointer down | Piano61 real-time playability contract | `npm test && PW_CHANNEL=chrome npm run test:browser` | task end, local browser suite |

## Ratchet baseline (never regress)

| Metric | Today (2026-12-12) | Direction |
|--------|--------------------|-----------|
| Project line coverage (`vitest --coverage`) | 91.48% | must not fall below 90.0% |
| Changed `src/**/*.ts` line coverage | 92.8% | must stay >= 90% |
| Main JS bundle (brotli, `size-limit`) | 85.29 kB | must not exceed 90 kB |
| Main CSS bundle (brotli, `size-limit`) | 2.36 kB | must not exceed 3.5 kB |
| Preview LCP | 112 ms | must not exceed 2500 ms |
| Preview CLS | 0.0000 | must not exceed 0.1 |
| Unit + Scorecard suite | 146/146 (28/28 scorecard = 100%) | must not fall |
| Playwright E2E suite | 18/18 | must not fall |
| Audio QA (`npm run check:audio`) | 20/20 | must not fall |
| Song Lab synthetic benchmark (`npm run check:songs`) | 8/8 checks + built-in demo map | must not fall |
| Latest verified (2026-12-13) | 192/192 unit, 28/28 scorecard, 21/21 browser, 17/17 composite, 20/20 audio, 4/4 song bench (11/11 checks), 92.71% coverage (93.8% changed), 85.83 kB JS, 2.38 kB CSS, LCP 108 ms, CLS 0, 0 axe findings, 1/1 Pages PWA | recompute with the checking commands before changing |

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|----|------|------|--------|-------|---------|
