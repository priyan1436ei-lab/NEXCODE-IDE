# NEXCODE Foundation Validation

This is the Phase 1 evidence ledger, not a declaration that the platform is
release-ready. Results are specific to the locked dependency tree and the
development machine; they do not establish a minimum supported Windows build.

## Environment and observed checks

| Item | Observed value |
|---|---|
| Development OS | Windows 11 Home, build 26300, 64-bit |
| Node.js / npm | 26.14.0 / 11.21.3 |
| Eclipse Theia | 1.78.0 |
| Electron | 45.4.1 |
| Clean dependency install | Passed previously with `npm ci`; repeat on a clean Windows machine remains a release gate |
| Extension TypeScript build | Passed with `npm run prepare --workspace=nexcode` |
| Fixture tests | 222 passed with `npm run test:fixture` on the Windows development environment |
| Fixture evidence runner | Four linked tests passed with `npm run verify:fixture` |
| Electron bundle | Development and production bundles passed after installing Visual Studio Build Tools 2022 v17.14.47, Windows SDK 10.0.26100.0, and the required MSVC libraries, then rebuilding the FFmpeg and Windows CA-certs native addons; language-server qualification and js-debug VSIX integrity verification also passed |
| Desktop startup | Reached Theia's `ready` state on the development machine |
| Desktop workbench smoke tests | All 38 production Electron journeys passed through `npm run test:desktop:production`, covering startup and 5,000-file workspace metrics, workspace/project lifecycle, appearance, permissions, Design/API/Database/Model/Agent/Requirements/Git/Parallel Reality, Explorer/editor/search/terminal, language-server startup, Python/Node launch configuration creation, recovery after abrupt exit, and layout restoration; the native folder picker is stubbed, so real OS dialog behavior remains untested |
| Desktop scale sample | The production 5,000-file journey recorded 4,475 ms fresh-profile-to-welcome, 429 ms trust-to-Explorer, 750 ms open-to-rendered-code, and 976 ms type-to-search-result. Reported working sets summed to 1,086 MiB across four Electron processes at the idle-5-second sample; this is a single-machine observation, not a release budget, and may count shared pages |
| Requirements view | Electron smoke tests verify evidence status, source/test navigation, stale invalidation, and requirement create/edit/delete with permission confirmation |
| Architecture view | Electron smoke test opens the attendance fixture topology and verifies a source-import edge from the declared test file |
| API view | Electron smoke test sends a POST to a local HTTP fixture and verifies status, headers, and JSON response |
| Model Studio | Electron smoke test connects to a local Ollama-compatible fixture and discovers two available models |
| Agent Studio | Electron smoke tests verify cancellable Ollama plan generation, explicit plan approval, and declared Node test launch in an integrated terminal |
| Permission Dashboard | Electron smoke test verifies workspace read/edit, shell, network, install, delete, secret and deploy policy controls |
| Design preview | Electron smoke test loads a loopback-only HTML preview through a sandboxed iframe |
| Database Studio | Electron smoke executes a read-only SQLite query and renders its result; backend regressions cover CRUD and release one-off query handles |
| Parallel Reality | Direct regression creates detached Git worktrees and runs the shared test command in two alternatives |
| Windows packaging | `npm run dist:win` built the unsigned 237,995,888-byte x64 NSIS installer. The manifest records SHA-256 `effd53128b27edbfe6b084c2223daef1a247adc757f3dccc6e340753d11409f7`, a null revision because this worktree is dirty, and `installed-smoke-only`; `scripts/verify-windows-installer.ps1` passed hash, install, launch, and uninstall checks in a temporary location. Signing and clean-machine/update qualification remain pending; electron-builder also reports the default Electron icon and missing repository metadata |
| Git service | Direct regression verifies status/diff/log/reflog, staged commits, branch workflows, configured-remote fetch/push, explicit selected-remote branch publishing with upstream setup, non-overwriting annotated tag creation/push, clean fast-forward-only pull, and stash/apply behavior in disposable repositories |
| Settings view | Electron smoke sets theme, editor font size and font family, and verifies the keyboard-shortcut reference |
| Language support | Bundled Pyright and TypeScript/JavaScript LSP pass stdio qualification for unsaved diagnostics, completion, cross-file definition/references, hover, local rename and diagnostic clearing; TypeScript formatting is also qualified; running/starting/stopped status-bar states and extension launch/restart/stop configuration are regression-tested for both; Python and native GDB/LLDB adapters have PATH/missing-tool regressions only, and remain unqualified in the installed UI |
| Provider capabilities | Ollama and OpenAI-compatible capability registry tests prohibit assumptions of feature parity; provider token-usage parsing covers Ollama, OpenAI-compatible, Gemini and Anthropic metadata without estimating monetary cost |
| Agent checkpoints | Direct regression creates a workspace checkpoint, changes a source file, restores the checkpoint, and verifies the original content |
| Checkpoint symlinks | Direct regression verifies junction and symbolic-link entries are excluded from workspace snapshots |
| Secret scanner | Direct regression finds private-key, API-key and password patterns while findings contain only file, line and rule evidence |
| Deployment Studio | Unit regression allows only the local npm build and Docker image build command shapes; cloud providers remain outside scope |
| Database Studio | Real SQLite backend tests cover create/insert/select and verify one-off queries release their file handles |
| Parallel Reality | Fixture test creates two detached Git worktrees and runs the same Node test file in each |
| Windows 10 compatibility | Not tested |
| Installer / update / uninstall | Not implemented or tested |
| Offline editor workflow | Desktop file open/edit/save passed while external HTTP(S) requests were blocked; clean-machine offline startup remains unverified |
| Workspace search | Added Theia's `@theia/search-in-workspace@1.78.0`; Electron smoke test finds and replaces a unique marker in a workspace file |
| Theia Electron defaults | Source reviewed: context isolation on, Node integration off, sandbox off; generated window options are empty |
| Electron packaged-runtime security | Not yet inspected and verified |
| Release qualification | Numeric startup/memory budgets, clean Windows install/update/uninstall, installer signature, and packaged-runtime verification remain pending |

## Git integration reconnaissance

The pinned Theia release does not publish `@theia/git@1.78.0` to npm. The
published `@theia/scm@1.78.0` package provides a source-control view and
extension points for providers; it is not itself a Git provider.
`@theia/plugin-ext-vscode@1.78.0` provides VS Code extension compatibility and
depends on `@theia/scm@1.78.0`. Open VSX publishes the upstream VS Code Git
built-in extensions `vscode.git@1.79.0` and `vscode.git-base@1.79.0`, both
MIT-licensed; Git depends on Git Base. Their declared VS Code API ranges are
compatible on paper, but the pair has not been run in NEXCODE.

These are the current provider candidate, not an adopted dependency. The
Theia CLI supports pinned plugin URLs, but its downloader does not verify
artifact checksums. Published SHA-256 values are
`vscode.git@1.79.0`:
`97b12863dc947f82dea2a5efe5441f54ab6c616a522d4a5173bcff4588897b83`;
`vscode.git-base@1.79.0`:
`2d4c787c47a500de4dc79738885e00df31df922c59c70607729dee8df5e383ba`.
The host integration was prototyped but not adopted: adding
`@theia/plugin-ext-vscode@1.78.0` caused the Windows bundle to require the
optional native module `@vscode/windows-ca-certs`. Its `node-gyp` build cannot
run in this environment because the available Visual Studio Build Tools lack a
Windows SDK. At the time, the trial also raised the production audit from 19
moderate findings to 41 findings (3 low, 38 moderate, 0 high); this dependency
delta needs advisory triage before adoption. Once the Windows SDK and advisory
review are addressed, add checksum verification and test plugin loading plus
Git status, diff, stage, commit, and branch operations in a disposable
repository. Do not treat adding `@theia/scm` alone as Git support.

The observed Windows build is not a supported-version promise. Establish the
minimum Windows release/build only after testing the app and native modules on
clean machines at the proposed floor. The current workflow targets
`windows-2022`, but its existence alone is not evidence that all user-facing
Windows versions work.

## Dependency and license inventory snapshot

Commands used:

```powershell
npm audit --json
npm audit --omit=dev --json
npm sbom --sbom-format=cyclonedx
npm sbom --sbom-format=cyclonedx --omit=dev
```

The latest full audit reported **37 findings: 32 moderate, 5 high, and 0 critical**
after adding the Windows packaging toolchain.
The production-only audit reported **20 moderate and 0 high**. The high
findings include the build-time Theia CLI/FFmpeg/unzipper chain and `tar` via
`node-gyp`. The audit's proposed Theia CLI remediation changes the Theia CLI
version and has not been applied; the dry-run non-forced audit fix made no
dependency changes. These results are not a security clearance. Review each
advisory's reachability and fix compatibility before release.

The CycloneDX command produced a full-tree SBOM with 782 component records and
a production-only SBOM with 279. Six full-tree components have no license
metadata: the two local workspace packages and `buffers@0.1.1`,
`chainsaw@0.1.0`, `jsonify@0.0.1`, and `union@0.5.0`. The production-only
output has no license metadata for the two local workspace packages.
License metadata is a triage aid, not a legal conclusion. Review actual
license texts, notices, transitive distribution obligations, and
Theia/Electron/native components before distribution. NEXCODE's own license
has not been selected and must not be inferred from dependency licenses.

The repository root now declares version `0.0.0`, matching its work-in-progress
status and allowing npm's SBOM command to represent the root package. This
does not select a distribution license or product version.

## Phase 1 remaining gate

- [ ] Re-run clean install, fixture checks, build, and startup on a clean
  supported Windows environment; preserve the CI run as evidence.
- [ ] Select and test a minimum Windows build, including relevant native
  dependencies.
- [ ] Review and resolve or explicitly scope all high-severity advisories;
  document any accepted residual risk and affected build-time/runtime scope.
- [ ] Review dependency license texts, notices, and redistribution terms;
  decide NEXCODE's own license with the repository owner.
- [ ] Inspect packaged Electron defaults and prove renderer sandbox,
  context isolation, navigation policy, and IPC boundaries.
- [ ] Validate an installable package and offline editor use; define the
  supported update/uninstall path.
- [ ] Agree on MVP requirements and measurable security, accessibility, and
  performance acceptance criteria.

Phase 1 stays **in progress** until these decisions and evidence are reviewed.
