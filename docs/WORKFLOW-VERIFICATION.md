# Developer workflows and qualification

Open a trusted workspace and use Ctrl+Shift+P to find NEXCODE commands.

1. Enable JS/TS project intelligence in Languages. Try F12, F2, hover, completion, document formatting and Organize Imports across two local modules. Introduce a type mismatch without saving and inspect Problems. Switch folders before the response returns and check for stale markers. The compiler snapshot is limited to 1024 files and 12 MiB. External dependencies and full language servers need separate qualification.
2. Select a runtime and run the active file. Review terminal commands before approval. For Python debugging, install debugpy in the Python available on PATH (python3 on Unix, python on Windows). Create Python Launch Configuration in a project without launch.json. Set a breakpoint and inspect Watch. The adapter runs independently of the chosen run interpreter.
3. Try fetch and fast-forward pull on a disposable branch. Test conflict choices and undo before saving. GitHub operations require an authenticated gh CLI. Test Explorer needs a compatible test provider.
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
