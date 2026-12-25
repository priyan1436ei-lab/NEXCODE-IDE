# NEXCODE development validation — 2026-12-25

This is an incremental engineering milestone, **not a Windows v1.0 release**.
It extends the existing Theia 1.78/Electron 45 project based on upstream
`3023a0dfdf057ba2dfdb14529f243737094829df`.

## Observed evidence

| Check | Result |
|---|---|
| Dependency install | `npm ci --ignore-scripts` succeeded (981 packages); native install scripts were not run |
| TypeScript extension build | `npm run prepare` passed |
| Fixture and service regressions | `npm run test:fixture`: 77 passed, 0 failed, 0 skipped (baseline: 65) |
| Declared attendance evidence | `npm run verify:fixture`: 4/4 linked tests passed |
| Electron native build | Blocked: Linux native-keymap rebuild requires X11/XKB development packages |
| Direct Theia bundle attempt | Blocked: download connection reset (ECONNRESET) during build generation |
| Windows desktop journeys/installer | Not executed; Windows environment not available |
| Dependency audit | `npm audit --json`: 0 critical, 5 high, 29 moderate affected packages |

Environment: Linux x64, Node v24.24.0, npm 11.21.3, Git 2.56.1.
These observations do not establish Windows compatibility or performance.

## Improvements

- Evidence: retire current evidence into local history when a new run starts,
  reject duplicate selectors and invalid timestamps, require real process success
  as well as matched TAP outcomes, serialize runs per workspace, capture runtime
  environment and optional Git revision. A cancelled run has no current report.
  CLI verification now uses the same backend as the Requirements studio.
- Architecture: TypeScript/JavaScript AST extraction of literal imports,
  exports and require calls; bounded transitive relative-module traversal.
  Dynamic resolution, alias resolution, other languages and runtime relations
  remain unsupported; require references may be shadowed.
- Design: opaque-origin sandboxed iframe and an opt-in component selection
  message parser. The sample is in `examples/design-preview/index.html`.
  Messages provide display-only metadata, never automatic file edits.
  Run a trusted local static server, open its loopback URL in Design Studio,
  and click a marked component. Source hints are unverified. Screenshot-assisted
  generation and verified source mapping are still open.
- Parallel Reality: re-run a shared test against edited retained worktrees,
  keep result/provenance and test-file hashes, reject path escape and
  unregistered worktrees. No automatic merge or winner. Same test hash does not
  establish equivalent dependencies or benchmark conditions.
- API: explicit no-redirect/omit-credentials fetch, secure sensitive-header
  transport, bounded 2 MiB response inspection and 30-second timeout.
- Database: SQLite authorizer blocks ATTACH/DETACH/virtual tables and unsafe
  pragmas, limits result counts, disallows symlink or hard-linked database path.
  Existing local CRUD is retained.
- Recovery: bounded recursive checkpoints, nested symlink exclusion,
  no overwrite of checkpoint IDs, preflight destination checks, atomic
  individual file replacements. Restore is an overlay, not deletion of files
  added since checkpoint. It is not whole-workspace transactional rollback.
- Release: manifest expects the actual named installer, excludes previous
  manifests and unrelated files, streams SHA-256, and identifies installer
  qualification as unverified.

## Dependency and release gates

The audit high-severity paths include tar and unzipper, and inherited
Theia CLI/application-manager/ffmpeg dependencies. Relevant advisories include
GHSA-7c32-79xj-j3jp and GHSA-2756-j7rr-9464. Do not apply a forced downgrade of
Theia to create a green audit. Resolve and test dependency upgrades and obtain
a fresh audit before release. The current release remains blocked.

Generate an SPDX dependency inventory with:
```powershell
npm sbom --sbom-format spdx > dependency-sbom.spdx.json
npm audit --json > dependency-audit.json
```
An SBOM is an inventory, not a license/legal review; collect actual licenses,
notices and distribution obligations separately.

## Remaining gate checklist

1. Clean Windows 10/11 x64 machine, supported build floor, dependency notices,
   installed native modules, offline and performance measurements.
2. Workbench with real OS picker, local Git and conflicts on Windows.
3. Representative real language-server and debugger journeys (not a matrix only).
4. OS-backed credential vault, token accounting and additional validated providers.
5. Background worker isolation, coordinated task ownership, backend-enforced
   approvals, and adversarial testing beyond renderer UI.
6. More framework adapters and complete evidence-history UI; evidence unsigned.
7. Alias and language-specific dependency resolution and graph visual verification.
8. Verified source mapping, screenshot-assisted proposals, desktop visual test.
9. Benchmark repetitions, resource measurements, full input fingerprint,
   untrusted execution sandbox, and worktree concurrency validation.
10. Additional database adapters, secure auth references and broader API collections.
11. Audit logs, dependency remediation, renderer/IPC permission boundary and
    hostile-workspace execution controls. Worktrees are not security sandboxes.
12. Clean Windows package/install/update/uninstall, signing, SBOM/notices,
    reproducible release and qualification report.

Release is **not ready** until these declared gates are reviewed and the
required evidence exists. The existing user workspace/repository is preserved.

## Follow-up Windows CI and path compatibility

GitHub Actions run 51751941766 installed dependencies and compiled the extension on
Windows Server 2022 / Node 26. The fixture stage passed 74 of 77 tests and exposed
three retained-worktree listing/removal/comparison failures. Git returned a
different path spelling than Node (Windows 8.3 aliases in the runner temp root).
The desktop and package stages were skipped by CI.

The follow-up implementation canonicalizes existing paths with
`fs.realpathSync.native` before containment and registration checks, uses
`git worktree list --porcelain -z` for unambiguous path records,
and normalizes selected aliases before comparison. The new regression covers
a junction alias plus a workspace name containing spaces and Unicode.
Linux verification: all 78 fixture tests passed; attendance evidence 4/4.
Windows requalification is required on the new commit.

References:
- https://git-scm.com/docs/git-worktree (porcelain format)
- https://nodejs.org/download/release/v24.22.1/docs/api/fs.html (native realpath)

CI run: https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51751941766

## Requirements Studio and dependency qualification follow-up

Windows CI run 51752987908 for commit `465e1995cb96be43692bb907fb29a0d69a868c33`
passed dependency installation, all fixture tests and fixture evidence generation.
Desktop smoke was running at the observation time; no installer was yet available.
This validates the Windows retained-worktree path fix, not the entire Windows release.

The next source update corrects per-root Requirements Studio test execution,
adds a Cancel Tests control and bounded archived evidence summaries, prevents
immediate cancellation from missing a run before asynchronous root resolution,
and rejects Windows alternate-stream/device paths in manifests. Historical
evidence is never used to verify current input hashes. Desktop smoke assertions
now derive expected timestamps from actual generated evidence, wait through the
temporary absence of current evidence during a run, and require cancellation
to leave no current report. The Design preview smoke additionally exercises
the opt-in component selection bridge. These updated desktop journeys await
Windows CI; the TypeScript build, 81 fixture tests, and 4 attendance tests passed
locally on Linux.

Run the repeatable dependency qualification check from the repository root:
```powershell
npm run qualify:dependencies
```
It records full and production JSON audits, SPDX inventory, declared lockfile
licenses, environment, Git revision and lockfile hash under `release-evidence/`.
It exits nonzero on unavailable audit/SBOM or high/critical findings; it does not
claim to be a legal license review or installer qualification.

Observed results: full tree 5 high / 29 moderate / 0 critical; production-only
0 high / 20 moderate / 0 critical. SPDX inventory generated successfully.
The lockfile lists 1,032 non-link package entries, including platform-optional
entries, with 5 missing declared licenses. Non-forced npm audit fix dry-run
proposed no changes. Registry inspection showed Theia FFmpeg 1.78.1 still
requires unzipper ^0.9.15; merely upgrading to that patch does not resolve
this high-severity chain. Do not force incompatible downgrades or overrides
before native-build qualification. The dependency security gate remains blocked.

Build/CI links:
- https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51752987908
- https://github.com/priyan1436ei-lab/NEXCODE-IDE/pull/2

## Archive dependency remediation and Windows desktop diagnosis

Run 51752987908 completed: clean dependency installation, 78/78 fixture tests,
4/4 attendance tests, native Electron rebuild, FFmpeg replacement, and browser,
Node and Electron bundles all passed on Windows Server 2022. Desktop execution
passed 22/26 tests. The four failures were Agent/Requirements evidence reads
during archive replacement, a stale hard-coded evidence timestamp, and a
workspace search result timeout. The previous follow-up addresses the
evidence timing/timestamp assertions; this update explicitly submits the
workspace search, targets the actual Theia result-line match rather than a
virtual-list wrapper, and retains the assertion that the file changes on disk.
The desktop fix is a hypothesis until Windows reruns it. CI skipped installer
packaging because the desktop smoke stage failed.

Targeted, pinned npm overrides update the deprecated Theia FFmpeg archive
dependency to unzipper 0.12.5 and the build-tool tar dependency to 8.2.1.
These are cross-major dependency overrides; their upstream consumers have
not declared those major versions. Synthetic archive tests exercise Theia's
Open.file/stream API and electron-builder/node-gyp's tar create/extract
(strip/filter) APIs, but are not substitutes for native Windows downloads,
rebuild, packaging, or license qualification. The initial nested-only override
did not resolve cleanly, so it was replaced by a validated top-level override.
No forced audit downgrade or Theia version change was used.

Fresh Linux results on the overridden lockfile:
- Clean npm ci --ignore-scripts: 894 installed packages; npm ls tar unzipper
  reports the intended versions without invalid dependencies.
- TypeScript prepare: passed; fixture suite: 83/83, including two archive tests;
  attendance verification: 4/4.
- Full audit: 0 high, 0 critical, 30 moderate (previously 5 high, 29 moderate).
  Production audit: 0 high, 0 critical, 20 moderate.
- SPDX inventory: generated; 945 non-link lock entries, 4 lack a declared
  license. The automated dependency scan gate passes; manual license review,
  evaluation of remaining moderate findings, and Windows native integration
  remain open.
- Lockfile SHA-256: a0c3f6d4deb6a7e429702dee2480a3fc35f7bc044a5b9cba43bd78b009a22224.

The Windows workflow now runs dependency qualification before desktop testing,
uploads evidence even on failure, and fails the installer artifact upload if
the expected files are absent. A successful development Electron bundle is
not a verified installed application.

Requalification of the updated evidence journeys:
https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51753641662


## Advanced IDE research milestone

See [IDE research and engineering](IDE-RESEARCH-AND-ENGINEERING.md) for the
source-backed comparison, new workbench profiles, revision and configuration
evidence, filtered child environment and candidate pipeline. Historical
run 51753641662 completed packaging, but newer run 51754351007 failed during
native installation because node-gyp 12's tar stream API was incompatible with
tar 8. Node-gyp 13.2.0 now uses the correct input API; 89/89 Linux tests and
fresh 0 high / 0 critical audit pass. Native Windows and production-app
qualification remain pending; the old installer is not the current build.
