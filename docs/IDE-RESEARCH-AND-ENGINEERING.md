# NEXCODE: comparative IDE research and engineering roadmap

25 December 2026 | Windows-first, local-first | Candidate 0.1.0-alpha.1

## Scope and method

Inputs: the supplied NEXCODE IDE Build Guide (21 pages), source audit, existing
12-phase plan, branch at 98d1eab, actual installed Theia 1.78.0 packages, upstream
official documentation and source manifests, Windows Actions logs from two
different commits. The results distinguish **observed**, **source-inspected**,
**implemented but not native-qualified**, and **proposed**. This is not a full
line-by-line audit of every third-party product, nor a performance leaderboard.
No proprietary user interface or source code was reproduced.

## Comparative research

| Reference | Architecture and useful design principle | NEXCODE decision |
|---|---|---|
| Eclipse Theia | Independent modular frontend/backend application, dependency injection and contribution points; extension composition and Monaco | Keep the installed platform; use typed services and separate provider interfaces. Do not fork entire IDE or assume all plugins are installed. |
| VS Code | User/workspace settings, portable profiles, command/keybinding customization, restricted workspace mode | Allowlisted visual profiles with explicit apply and reversible user-scope settings; future workspace associations and keymap editing require tests. |
| JetBrains IntelliJ IDEA | Inspection profiles, project-level versus IDE-level configuration, code analysis and sharing | Introduce reproducible inspection protocols and shared project preferences in a versioned schema, not arbitrary executable configuration. |
| Zed | Context-aware keymaps, agent profiles and configurable per-tool authorization; optional OS-level sandbox | Separate agent capability, action approval, execution and evidence. Default sensitive tools to denied or explicit authorization; do not claim policy is a sandbox. |
| Neovim | Configurable LSP client, Lua ecosystem, explicit trust for executable project configuration | Use standards-based language adapters and review executable configuration; keep portable profiles declarative, no scripting by default. |
| Helix | Incremental syntax parsing and integrated language-server workflow | Evaluate bounded incremental indexing and keyboard navigation; benchmark rather than claim equivalent latency. |
| LSP / DAP | Standardized messages for language navigation and debugger controls | Add actual servers, adapter lifecycle, capability discovery, and offline tests; matrix labels alone do not qualify language intelligence. |
| Electron | Context isolation, sandbox, restricted IPC/navigation and current dependencies | Inspect packaged renderer policy, narrow RPC access, and test hostile workspaces plus recovery. |

Sources:
- Theia architecture: https://theia-ide.org/docs/architecture/
- Theia application composition: https://theia-ide.org/docs/composing_applications/
- Theia services and contributions: https://theia-ide.org/docs/services_and_contributions/
- Theia extension compatibility and Open VSX: https://theia-ide.org/docs/user_install_vscode_extensions/
- Theia plugin-host source manifest: https://github.com/eclipse-theia/theia/blob/master/packages/plugin-ext/package.json
- VS Code profiles: https://code.visualstudio.com/docs/configure/profiles
- VS Code settings: https://code.visualstudio.com/docs/configure/settings
- VS Code workspace trust: https://code.visualstudio.com/docs/editing/workspaces/workspace-trust
- IntelliJ inspection profiles: https://www.jetbrains.com/help/idea/customizing-profiles.html
- IntelliJ configuration structure: https://www.jetbrains.com/help/idea/directories-used-by-the-ide-to-store-settings-caches-plugins-and-logs.html
- Zed keybindings: https://zed.dev/docs/key-bindings
- Zed agent tool permissions: https://zed.dev/docs/ai/tool-permissions
- Zed agent tools: https://zed.dev/docs/ai/tools
- Neovim option trust: https://neovim.io/doc/user/options/
- Neovim LSP: https://neovim.io/doc/user/lsp/
- Helix source and capabilities: https://github.com/helix-editor/helix
- LSP: https://microsoft.github.io/language-server-protocol/
- DAP: https://microsoft.github.io/debug-adapter-protocol/overview.html
- Electron security: https://www.electronjs.org/docs/latest/tutorial/security/
- node-gyp 13.2.0 changelog: https://github.com/nodejs/node-gyp/blob/main/CHANGELOG.md

## Source analysis and architecture decision

This repository already has native workbench, explorer, file service, workspace,
terminal, search, editor and preferences capabilities from the Theia composition.
NEXCODE-specific browser widgets are registered in
`nexcode/src/browser/nexcode-frontend-module.ts`; backend services and RPC
handlers are registered in `nexcode/src/node/database-backend-module.ts`.
The app composition is `electron-app/package.json`. Installed editor schemas
were inspected at `@theia/editor/src/common/editor-generated-preference-schema.ts`
to confirm the workbench profile keys and allowed values. The installed
`node-gyp/lib/install.js` source was inspected to identify the native header
stream extraction call. `@electron/rebuild` uses the node-gyp programmatic
runner, so changing that dependency also requires native integration tests.

Recommended modular evolution:

    Workbench + command/keymap contributions + settings
          | typed RPC / explicit workspace and operation context
    Language adapters | Git | API/DB | Design | Evidence repository
          |                              |
    Coordinator -> proposed changes -> approval -> execution -> evidence
          |                              |
    Bounded worker processes              checkpoint/operation journal
          |
    Local model or explicit remote provider, separately permissioned

Do not grant direct backend execution to an imported profile, tool result, or
a model-generated command. A trusted root is not an OS sandbox. Keep generic
extension installation disabled until compatibility, permission, provenance,
license, update and rollback checks exist.

## Current build additions

- Workbench profile v1: four presets (Balanced, Focus, Large text / contrast,
  Compact review), 11 editable settings, validated JSON capture/import,
  explicit user-scope apply and best-effort rollback using prior user-scope
  values. Unknown keys and invalid values are rejected. No executable commands,
  access tokens, plugins, permissions or provider settings are accepted.
  Workspace overrides may take precedence. Profiles are shareable JSON
  snapshots, not automatic per-workspace switching or cloud sync.
- Evidence context: Git HEAD and selected root configuration/lockfile hashes
  recorded before each run and rechecked afterward; UI requires current
  revision, config, manifest and linked file hashes and shows the reason for
  nonverification. Local folders are explicitly labelled; legacy reports need
  rerun. Visible Requirements Studio periodically refreshes Git status.
  This is not a complete transitive dependency fingerprint, dirty-state
  attestation, signature or tamper-resistant log.
- Child environment: declared Node tests inherit allowlisted OS runtime paths
  and locale rather than arbitrary parent variables. Real synthetic regression
  proves a secret is absent. The tests still run under the user's permissions,
  can access files and network, and are not isolated by the OS.
- Native packaging: previous run 51753641662 on d1862ca passed Windows install,
  fixtures, desktop smoke, packaging and uploaded artifact 17836512666
  (194,173,693 bytes). Run 51754351007 at 98d1eab failed Windows npm ci because
  node-gyp 12.4.0 calls tar.extract as a writable stream, but tar 8 requires
  input or file. Upgrade node-gyp to 13.2.0 (upstream switched to tar 8) and
  override the old electron-rebuild dependency to that version. Keep tar 8.2.1
  and unzipper 0.12.5. Add actual streamed archive API regression. New supported
  host Node range ^24.15.0 or >=26.0.0. Programmatic runner API and synthetic
  streams pass; Windows native installation and production bundle still need CI.
- Release: application candidate version 0.1.0-alpha.1; development and production
  build commands separated. CI runs production desktop smoke before production
  packaging. Manifest includes Git commit, lock hash and toolchain and explicitly
  marks signature / installed-app verification as not performed. It does not
  assert that a nonempty file is a qualified installer.

## 12-phase prioritized acceptance matrix

| Phase | Priority | Next deliverable | Evidence to retain |
|---|---|---|---|
| 1 Foundation | P0 | Clean Windows 10/11 support floor, aligned host toolchain, dependency notices and renderer policy | Native install log; exact commit, lock and platform; SBOM, vulnerability triage, manual license review |
| 2 Workbench | P1 | Profiles, workspace association, dark/light/contrast, command registry, keymap editing, unsaved recovery, multi-root | Profile import/export round trip, keyboard-only workflow, paths with Unicode and spaces, offline restart |
| 3 Language | P1 | TypeScript semantic navigation, rename and diagnostics, language-server health, real Node debugger; then Python | Two-package reference/rename and breakpoint/step/variable tests, server and adapter versions, missing-tool behavior |
| 4 AI gateway | P1 | Local and remote model discovery, capability matrix, OS-backed credential vault, cancellation, token and cost tracking | Labeled provider runs with synthetic input and explicit approval, latency and invalid-key recovery |
| 5 Agent engine | P0/P1 | Typed tools, deterministic approval boundary, immutable previews, resumable job state, isolated worker and ownership | Denied action has no side effects; competing edits rejected; interrupted operation recovers |
| 6 Evidence | P0 | Revision and config qualification, imported-helper fingerprint, dirty state, test adapters, requirement owner/criteria | Change empty commit, lock, helper, selector, cancel and non-Git folder; distinguish reasons |
| 7 Architecture | P1 | Alias, workspace-package and cycle resolution; affected tests; graph provenance | Known fixture graph, measured unsupported/missing edges, bounded indexing |
| 8 Design | P2 | Responsive viewport presets, verified component navigation, keyboard and accessibility checks | Trusted local React app component-to-source test, screenshot comparison and rejected edit |
| 9 Parallel Reality | P1 | Repeated comparable benchmark, immutable protocol fingerprints and explicit differences | Pinned revisions, patch digests, environment and fixture fingerprints, time and memory distributions |
| 10 API/DB | P1 | OpenAPI import, variable/secret references, collections, assertions, Postgres adapter and rollback | Offline collection replay, timeout, credentials not serialized, disposable transactional database test |
| 11 Security/recovery | P0 | Backend enforcement, per-tool policy, operation journal and reviewed rollback, packaged IPC inspection | Synthetic hostile workspace, denied calls, crash recovery, file-open and renderer negative tests |
| 12 Release | P0 | Production build, signed candidate, test installed binary, offline upgrade/uninstall | Installer checksum, signature, test logs, clean OS images, update integrity and rollback |

## Benchmark collection protocol (not yet measured)

Use a small two-package TypeScript/SQLite API, a medium real open-source project
with pinned commit and licensed fixture, and a synthetic large project. Use
the same machine and project for comparison; record tool versions, CPU/RAM,
OS, storage, cold/warm cache condition, active extensions and exact steps.
Run at least five repetitions for startup, open/search, first diagnostics,
rename preview, test turnaround, and indexing. Record median and slower-tail
measurements plus peak working set and CPU usage, not just best-case latency.
Record failures, timeouts, unsupported functionality and offline behavior.
Compare against installed reference IDEs only after actually measuring them.
No fabricated speed, adoption, ranking or 'world best' claim.

For AI benchmarks use identical model/version, prompt scope, tool permission,
fixture and acceptance criteria. Report correctness, rejected edits, human
review burden, latency, tokens and any cost separately. A passing test is
not evidence of complete security or correctness.

## Qualification snapshot

- Linux Node 24.24.0: clean npm ci --ignore-scripts (894 packages), TypeScript
  prepare, 89/89 fixture tests; 4/4 attendance selectors (overlap with suite).
- Fresh dependency report: full 0 high, 0 critical, 30 moderate; production
  0 high, 0 critical, 20 moderate. SPDX inventory available, 945 non-link lock
  entries, 4 without declared licenses. Manual review remains open.
- Lock SHA-256: 4fca00416bd61605d1ef18d6f90a4d31203fc3662f3418ae762b83b7d7b4362d.
- Older, real Windows artifact: https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51753641662
- Failed newer native install: https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51754351007
- New Windows run, production-mode behavior, profile UI smoke, packaged
  executable, signed upgrade/rollback/uninstall and clean OS qualification:
  pending. No new Windows installer is claimed by this local evidence.
