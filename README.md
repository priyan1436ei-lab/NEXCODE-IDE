# NEXCODE

**Windows x64 · Desktop alpha** | [Windows builds](https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/workflows/windows-build.yml) | [Development workflows](docs/WORKFLOW-VERIFICATION.md) | [Security and performance](docs/PRODUCT-READINESS.md)

## Start here

Choose a successful main build and download the **nexcode-windows-x64** artifact. Extract the archive before running the installer. CI installers are for testing and may be unsigned. Keep system security protections enabled.

For source development use Node 26 on Windows with Git and the native build prerequisites below. From the repository root run `npm ci`, `npm run test:fixture`, `npm run build:electron`, then `npm run start:electron`. Use `npm run dist:win` for the installer.

- Open **Settings → Workbench preset** and choose **Large project** to reduce visual effects or **Visual navigation** for more editor cues. Select **Load preset**, review the changes, then **Apply profile**. Save a snapshot of your preferred settings first.
- Open **Project Pulse** for live backend metrics and Git status. Git displays 100 changed paths per page. Use **Next paths** and **Previous paths** to navigate.
- Open **Agent → Project memory** to save encrypted notes. Keep your passphrase safe. Review the prompt before sharing any content with a model.

## Project background

**Think. Design. Build. Verify. Deploy.**

NEXCODE is a Windows-first, local-first development environment planned around a
Theia desktop foundation. Its defining goal is to connect project requirements
to implementation and reproducible test evidence, rather than treating generated
code as proof that a feature works.

Phase 1 release gates remain in progress while Phase 2 workbench development
continues. The Theia desktop starter and NEXCODE extension build successfully,
and the Windows Electron app launches to the ready state. The Welcome view
supports Create Project, Open Folder, and Open Recent; desktop smoke tests also
cover creating files and folders from Explorer, opening a workspace file,
editing/saving it with external HTTP(S) requests blocked, searching and
replacing workspace contents, and running commands in multiple integrated
terminals. The Architecture view displays a 2D manifest-derived topology linking
requirements, source files, and test selectors. The API view supports GET,
POST, PUT, DELETE, and PATCH requests with JSON headers and response inspection.
The Model Studio tests a local Ollama endpoint and discovers available local
models without storing credentials. The Permission Dashboard separates deny,
ask, and allow controls for sensitive action classes. A Windows CI workflow, initial threat model, and deterministic
requirement fixture are in place. The Requirements view reads
`.nexcode/requirements.json`; a desktop smoke test confirms the attendance
fixture renders both requirements as verified, displays run metadata and
individual test outcomes, and opens linked source/test files.
Evidence automatically becomes stale when a linked manifest, source, or test
file changes. The fixture can generate local test-run evidence tied to current manifest,
source, and test hashes. Generic test-framework integration and signed
attestations remain unimplemented.
Dependency security review, license inventory, and Windows support-floor
validation remain pending.

See the [master development plan](docs/MASTER_DEVELOPMENT_PLAN.md) for product
scope, architecture, security requirements, phase gates, and release criteria.
The [implementation status matrix](docs/IMPLEMENTATION_STATUS.md) separates
implemented vertical slices from external release gates.
The [foundation validation ledger](docs/FOUNDATION_VALIDATION.md) records
observed platform/build results and the remaining Phase 1 release gates.

## Development

The Windows desktop build requires Node.js 24.15+ within the 24.x line, or 26+, Python 3, Visual Studio
Build Tools with the C++ workload, and a Windows SDK. Run install/build
commands from a Visual Studio Developer Command Prompt so native dependencies
can find the compiler and SDK.

```powershell
npm ci
npm run test:fixture
npm run verify:fixture
npm run test:desktop
npm run build:electron
npm run start:electron
```

## Latest engineering milestone

See [2026-12-25 validation](docs/VALIDATION-2026-12-25.md) for the latest source changes, historical fixture/service tests, environment limitations and release blockers. Windows v1.0 is not qualified.

## Workbench customization and research

Open **NEXCODE Settings → Workbench profiles** to select a preset, edit
appearance preferences, capture a portable JSON profile and explicitly apply
it. Profiles never import commands, credentials, plugins or permissions.
The Requirements Studio now checks the current Git revision and selected
configuration/lockfile hashes as well as linked files and selectors. Rerun legacy
evidence to qualify the current inputs.

For the comparative IDE research, source analysis, current milestone and
benchmark/acceptance roadmap, see [IDE research and engineering](docs/IDE-RESEARCH-AND-ENGINEERING.md).
The production candidate build uses `npm run test:desktop:production` and
`npm run dist:win`. An installer is not a qualified release until tested
on clean Windows machines.

## Native-inspired appearance and security activity

Open **NEXCODE Settings** to switch between the original Slate and Pearl
themes, or choose the built-in classic and high-contrast themes. Open
**Security Studio → Refresh audit history** to inspect bounded, locally stored
agent edit and secret scan events. Risky custom project execution requires a
trusted workspace. See [native-style and security follow-up](docs/NATIVE-STYLE-AND-SECURITY.md)
for qualification evidence and remaining release gates.

## Theia desktop workbench

NEXCODE uses the [Theia Electron example](https://github.com/eclipse-theia/theia/blob/master/examples/electron/package.json) as its composition reference. The app pins Theia contributions to 1.78.0 in electron-app/package.json. Product commands and views live in the nexcode workspace. The Theia CLI generates the Electron frontend and backend, then esbuild bundles them. Keep generated files out of source control.

- Open one project, then open related JS/TS files. Choose **View → Languages → Check open JS/TS editors in Problems** or run **NEXCODE: Check Open JS/TS Editors** from the command palette. The local compiler checks eligible open buffers including unsaved edits (64 files, 1 MiB total). Closed imports can produce missing-module errors. Editing or closing a checked document clears this snapshot. Run the command again to refresh.
- File Search, Output, Console, Tasks and Debug use official Theia modules. Inspect task commands before running them. They can execute local programs with your account permissions.
- Outline, call/type hierarchies and bulk edits require language providers. The SCM, testing and debug frameworks need corresponding providers or adapters. This build does not automatically install marketplace extensions or provide a sandbox for external tools.

On Windows, run `npm ci`, `npm run test:fixture`, `npm run verify:fixture`, then `npm run test:desktop:production`. Use `npm run dist:win` for packaging. Check signing, installation and uninstall separately before distribution.

## Glass workbench and language tools

On a fresh layout, open tools from View as needed. The editor bundles 89 Monaco basic syntax IDs (including variants), plus JSON and JSONC token coloring. Syntax highlighting does not provision language servers, runtimes or debuggers.

- New profiles use Glass Midnight. Use **Toggle NEXCODE Settings** in the command palette to choose Glass Dawn, four accent colors, three material levels or reduced motion. Use Solid to remove glass blur. Existing theme preferences take precedence.
- **View → Languages → File icons** edits a language badge and color. Reset restores the bundled style. The 69 groups cover 144 suffixes. A badge does not indicate a language server is running.
- **Ctrl+Shift+X** opens Open VSX. Search for a language, check the publisher and compatibility, and review the install dialog. Package installation defaults to Deny. Set it to Ask in Permissions before installing. Network permission is required for this install flow. Catalog queries may contact Open VSX independently. Installed extensions can execute code as your user. UI confirmation is not OS isolation. Some tools require a separate SDK, language server or debugger. No external language packs are silently installed.
- Search uses the existing Rust ripgrep executable. The backend now streams line-buffered matches, caps matching lines per file for bounded single-line queries and stops active searches on disconnect. Search-on-type defaults to 145 ms and following symlinks defaults to off. Both remain configurable.

### Design and implementation references

| Source | Design decision |
| --- | --- |
| [Theia Electron example](https://github.com/eclipse-theia/theia/blob/master/examples/electron/package.json) and [extension installation](https://theia-ide.org/docs/user_install_vscode_extensions/) | Compose the plugin host, VS Code compatibility layer, Open VSX and keyboard shortcuts as version-aligned modules. |
| [VS Code extension service](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/extensions/common/abstractExtensionService.ts) | Use the host activation lifecycle instead of starting every language tool at launch. |
| [Zed workspace](https://github.com/zed-industries/zed/blob/main/crates/workspace/src/workspace.rs) | Keep panes and docks under the existing workbench layout manager. |
| [ripgrep traversal](https://github.com/BurntSushi/ripgrep/blob/master/crates/core/main.rs) and [Cursor public indexing notes](https://cursor.com/changelog/0-12-1-0-12-3) | Retain native search and ignore handling. No cloud codebase index is added here. |
| [Apple materials](https://developer.apple.com/design/human-interface-guidelines/materials) | Keep code surfaces readable and limit glass effects to controls and navigation. |

Windows desktop tests record performance.json and screenshots in the desktop evidence artifact. Compare multiple runs on similar hardware before interpreting latency differences. Electron process working sets may overlap and omit external workers.

[Developer customization guide and engineering review](docs/IDE-CUSTOMIZATION-REVIEW.md)
