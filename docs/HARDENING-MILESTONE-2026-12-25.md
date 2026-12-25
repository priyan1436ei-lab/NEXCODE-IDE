# NEXCODE hardening milestone — 25 December 2026

This is an incremental engineering delivery, not a declaration of production readiness.

## Prior native Windows baseline

The Windows workflow [51757142543](https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51757142543)
at development head `d8b098a0994d1e91674c6c786c930c27778b5c75` passed
npm CI, 89 fixture tests, the four requirement selectors, dependency qualification
(30 moderate full, 20 moderate production, no high/critical), native rebuild,
and production bundle. Desktop automation passed 25 of 26 tests; workspace
search timed out, so packaging was skipped. An earlier installer artifact is
not evidence for the newer revision.

## Changes in this milestone

* Languages view: saved TS/JS source snapshot analysis through a typed local RPC
  and real TypeScript language service. Cross-file semantic and syntax diagnostics,
  hover, definition locations and completion results. No workspace scripts,
  tsconfig plugins or arbitrary disk paths are loaded by the analysis service;
  only explicitly selected sources and bundled TypeScript standard libraries.
  Conservative portable relative path validation, 64 files and 1 MiB aggregate
  limits; UI refuses symbolic links. Source-level diagnostics are not LSP
  diagnostics in the editor. The previous support matrix now distinguishes
  editor-built-in capabilities from external LSP support.
* Node Inspector qualification: a loopback-only client proves pause, local
  variable inspection, step-over and resume against an actual Node child.
  It is a protocol qualification utility, not a DAP adapter or integrated
  IDE debugger. It is not exposed over backend RPC.
* Dependency hardening: rimraf 6.1.6, vulnerable minimatch 7–11.0.7
  overridden to 11.0.23, semver 7–7.8.5 overridden to 7.8.6,
  react-tooltip's uuid to 11.1.1, and Mocha's glob to 15.0.12.
  The final compatibility checks exercise direct consumer APIs and actual
  Mocha glob-based test discovery. Major transitive overrides require
  Windows desktop and packaging qualification; audit counts do not
  certify runtime compatibility or license acceptance.
* Search desktop test now waits for the actual named result, uses debounced
  search-on-type rather than immediately submitting a stale query, validates
  the real ripgrep binary and captures failure diagnostics. It still opens,
  changes, saves and reads the matching file from disk.
* Windows release workflow now requires SHA-256 verification, installation
  into a fresh runner-temp folder, launching the installed application,
  observing the welcome view, and silent uninstall. Qualification report
  and screenshot are separate artifacts. Signature verification is explicitly
  not performed. The NSIS command line follows the
  [official installer usage](https://nsis.sourceforge.io/Docs/Chapter3.html).
* Repeatable cold 25-file language-service benchmark, two warmups then six
  measurements, with median, nearest-rank p95, CPU, platform, Node version,
  source and lock hashes, and dirty-worktree indicator. This is not a
  startup, memory, editor latency or cross-IDE benchmark.

## Reproduction

```sh
npm ci
npm run prepare --workspace=nexcode
npm run test:fixture
npm run verify:fixture
npm run qualify:dependencies
npm run benchmark:language
npm run test:desktop:production  # requires native Electron toolchain/display
npm run dist:win                 # Windows runner
```

On Windows CI after packaging, run `./scripts/verify-windows-installer.ps1`.
The installer manifest intentionally remains an artifact identity manifest;
the independent installed-smoke report records installation qualification.

## Acceptance gates still open

- Native Windows rerun for this exact branch revision (including new Languages
  desktop integration test, search test, installer installation and uninstall).
- Actual LSP integration with lifecycle, editor synchronization, diagnostics,
  cancellation and multi-language representative fixtures.
- Editor-integrated DAP debugger with launch configuration, safe execution
  approval, breakpoints, call stacks, scopes, stepping and cleanup.
- Independently isolated agent workers, least-privilege execution, resource
  limits, ownership/locking and cancellation; Git worktrees alone are not
  a process-security boundary.
- Extension discovery, installation, integrity verification, activation,
  disable/uninstall, compatibility and permissions; no executable third-party
  plugin host added by this milestone.
- Signed installer and offline/clean physical Windows validation; broad
  representative startup, large-workspace, responsiveness and memory benchmarks.
- Manual license review, ongoing advisory monitoring and validation of
  transitive dependency overrides.

The current branch changes must remain separate from main until reviewed.

## Observed local pre-commit qualification

Linux x64, Node v24.24.0, npm 11.21.3; clean `npm ci --ignore-scripts`,
dependency tree inspection, TypeScript clean/build, **96/96 fixture tests**,
**4/4 requirement selectors**, full and production audits both **0 findings**,
and SPDX inventory generation succeeded. The clean install deliberately skipped
native lifecycle scripts on Linux; native Windows CI must run regular npm CI.
The lockfile SHA-256 was
`49c144ef1e3dd5735eeb3581b6f73c9e12406f9b4c8bcb9c21b9ba162ae6c0bc`.
The 25-file benchmark measured median 170.01 ms and nearest-rank p95 197.39 ms
on AMD EPYC 9V74 (six measured runs). These are local observations for the
tested source snapshot, not Windows or production guarantees. Manual review of
the SPDX and declared licenses (four packages without declared licenses)
remains required. Native desktop and Windows installation remain pending.
