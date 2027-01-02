# Developer workflows and qualification

Open a trusted workspace and use Ctrl+Shift+P to find NEXCODE commands.

1. Enable JS/TS project intelligence in Languages. Try F12, F2, hover, completion, document formatting and Organize Imports across two local modules. Introduce a type mismatch without saving and inspect Problems. Switch folders before the response returns and check for stale markers. The compiler snapshot is limited to 1024 files and 12 MiB. External dependencies and full language servers need separate qualification.
2. Select a runtime and run the active file. Review terminal commands before approval. For Python debugging, install debugpy in the Python available on PATH (python3 on Unix, python on Windows); NEXCODE verifies the interpreter can import debugpy before starting the adapter and gives install guidance when it cannot. Create Python Launch Configuration in a project without launch.json. The generated profile explicitly uses the active file, workspace cwd, internal console, just-my-code, and no stop-on-entry. Set a breakpoint and inspect Watch. The adapter runs independently of the chosen run interpreter.
3. Use Fetch Remotes, Pull (Fast-forward only), Push Current Branch, Publish Branch, Stash Tracked Changes, Apply Stash, Create Annotated Tag, and Push Tag on a disposable branch. Fetch updates remote-tracking refs without changing working files; pull requires a clean worktree and refuses divergence instead of creating a merge; push follows the configured Git push target. Publish Branch selects a configured remote, pushes the current branch, and sets its upstream. Tag creation annotates current HEAD and refuses existing tags; pushing a tag selects a configured remote without force-updating existing remote tags. Stashing leaves untracked files in the worktree and stores tracked content in the local, unencrypted Git database; applying a selected stash requires a clean worktree, may create conflicts, and retains the stash entry. Recent HEAD Reflog displays the latest local branch movements read-only. Each network operation requires confirmation and network permission; local mutations require workspace-edit permission and explicit confirmation. Git uses its configured credential manager. Repository hooks may run. Test conflict choices and undo before saving. GitHub API operations require an authenticated gh CLI. Test Explorer needs a compatible test provider.
4. Enable encrypted recovery and check history after editing for several minutes. Verify restore with the correct password in the same project. Toolbar preferences synchronize locally. No cloud account is used.
5. Check SQLite schema and query plans, reverse dependencies, preview width and HTTPS API token handling. Secret persistence depends on native key storage. Docker, remote shells and other database clients require installed command-line tools. Shell sessions do not mount remote workspaces.
6. Treat scripts/windows-release.ps1 and scripts/update-windows.ps1 as unqualified release tooling. Test only on disposable Windows machines with a trusted signing identity and numeric release versions. Check invalid signatures, incorrect hashes, downgrade refusal, failed install and rollback before enabling distribution. Updates require explicit invocation.

## Linux checks

- npm run build --workspace=nexcode
- npm run test:fixture (139 passed)
- npm run verify:fixture (4 passed)
- npm run build:electron:production (browser, node and Electron compiled)
- python scripts/qualify-debugpy.py (debugpy 1.8.23 protocol smoke test)
- node --expose-gc scripts/qualify-scale.mjs (100,000 generated files for ripgrep search and a separate short compiler heap check)

Desktop UI, sustained memory use, multi-monitor behavior, live remote services and signed Windows installation remain unverified. The search benchmark does not measure IntelliSense over 100,000 files.

## Python DAP qualification

On the Windows development environment, `node scripts/qualify-python-debug-adapter.mjs` passed in a disposable virtual environment with Python 3.15.2 and debugpy 1.8.23. The harness resolves the interpreter through NEXCODE's actual Python `DebugAdapterContribution`, checks the adapter arguments and import preflight, then verifies adapter launch, breakpoint hit, stack frame, local variable inspection, watch evaluation, continue, and termination. The temporary environment was removed afterward. This qualifies the real adapter-resolution and debugpy stdio/DAP protocol paths, not NEXCODE's Theia UI journey or a packaged desktop build.

`node --test tests/node-inspector.test.mjs` exercises Node's loopback Inspector protocol directly. It is not a DAP adapter or an integrated NEXCODE Node debugging journey; Node launch debugging remains an open gate.

NEXCODE pins [Open VSX `ms-vscode.js-debug` 1.151.0](https://open-vsx.org/api/ms-vscode/js-debug/1.151.0) in the Electron plugin manifest, downloads the packed VSIX into `server-plugins`, and verifies its SHA-256 and extension metadata before building. The verified manifest declares MIT, VS Code engine `^1.80.0`, Node debugger types and activation events, and limited untrusted-workspace support; the installed Theia plugin host declares API `1.146.0`. The extension also requests proposed `workspaceTrust`, `tunnels`, and `browser` APIs, so host support cannot be inferred from its version range. The existing local plugin runtime and Electron resource packaging include this directory. Plugin-host activation, trust/permissions behavior, proposed-API compatibility, and a real desktop DAP launch journey remain unqualified.

## Larger projects, native debugging and SQLite

Above 1,024 sources or 12 MiB, the workspace scanner retains a path index and compiles open editors with their reachable literal relative imports. The active graph still has the same compiler limits. This partial mode disables project rename and references. Aliases, packages, computed imports and symbols from unrelated files can be absent. The directory walk stops at 250,000 entries. The scale script now uses the same path index against ripgrep output and verifies a cross-folder TS2322 diagnostic with an unsaved overlay. It bypasses the GUI file service.

Architecture Studio resolves relative imports and aliases from a root `tsconfig.json` or `jsconfig.json` `compilerOptions.paths` mapping, including relative `extends` chains and arrays and package configs found in workspace `node_modules`, bounded to 16 config files. Package lookup supports an explicit JSON subpath, the package's `tsconfig.json`, or its `package.json` `tsconfig` field. Package `exports` maps are not used. Unresolved local aliases are counted separately from resolved imports, and external imports are intentionally excluded from the workspace graph.

For C, C++ or Rust install lldb-dap or a DAP-enabled GDB on PATH, build a local binary with debug symbols, then select the LLDB or GDB launch configuration. Set program to your actual binary path if it differs from main or main.exe in the workspace root. Only launch is supported. Adapter resolution now checks PATH and reports installation guidance when the tool is missing; tests use temporary executable stubs and do not qualify native debugging.

In Database, select Browse tables to inspect SQLite tables and views. Columns, Count and First 100 rows run read-only queries against the workspace database. Switching workspace clears the query and results.

## Settings sync and WSL

Open NEXCODE Settings and expand Sync profile over HTTPS. Use a trusted HTTPS JSON object endpoint that accepts GET and PUT, allows the application origin and headers through CORS, exposes a strong ETag and enforces If-Match and If-None-Match. Use a dedicated test object first. Optional bearer access requires secret permission. Enter the token after the URL. Each transfer needs explicit confirmation. No background sync is enabled.

Capture and inspect your settings before Upload draft. On another machine use Download draft, review the preferences and choose Apply profile. Save local edits before downloading. Upload to an existing object requires a previously obtained version. If another client updates it, save the local draft separately, retrieve the new version and reconcile the changes. Only allowlisted presentation preferences and the profile name are portable.

On Windows, start an installed WSL distribution. From the command palette select NEXCODE: Open WSL Workspace Folder. Enter its distribution name and a Linux directory such as /home/user/project. This opens a Windows file share. It does not install a remote execution agent. Validate saving, watching and Git on the intended Windows/WSL setup before using it for production work.

## Language servers

Open a trusted local project. In the command palette select **NEXCODE: Start Language Server**, choose Pyright or TypeScript and JavaScript, and review the prompt. Python analysis and TypeScript/JavaScript intelligence run locally using bundled servers. The status bar shows running, starting, or stopped servers with names; click it to start or restart. Open source files and use hover, F12 and Problems. Use **NEXCODE: Restart Language Server** to recover a selected server; use **NEXCODE: Stop Language Servers** before switching providers. Changes to workspace folders stop the clients.

The other choices use separately installed native programs on PATH. Windows requires executable files, not command wrappers. Available integrations include clangd, rust-analyzer, gopls, jdtls, lua-language-server, zls, sourcekit-lsp, ruby-lsp, kotlin-language-server and csharp-ls. Install their SDKs separately. Avoid enabling multiple providers for the same language. Servers run with the local user's permissions. Only start trusted tools on trusted projects.

The desktop build installs locked host dependencies and runs scripts/qualify-languages.mjs against the staged Pyright and TypeScript servers. It verifies unsaved diagnostics, completion, cross-file definition/references, hover, local rename and diagnostic clearing for Pyright, TypeScript, and JavaScript; TypeScript formatting; and TypeScript `paths`/`tsconfig.json` and JavaScript `paths`/`jsconfig.json` aliases. This protocol check is separate from the desktop startup test; bundler-specific aliases and full editor UI journeys remain unqualified.
