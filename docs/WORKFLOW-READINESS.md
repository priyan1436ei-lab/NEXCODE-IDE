# NEXCODE workflow review

Baseline 886a8f1. Count each check once. These are selected release checks, not a product completion percentage. A build alone does not close a check.

## Covered by local tests or a real adapter

| # | Check | Evidence |
|---|---|---|
| 1 | Cancel a note lock without losing edits | project-memory.test.mjs |
| 2 | Reject a stale encrypted note save or delete | project-memory.test.mjs |
| 3 | Keep permission resets effective during note saves | project-memory.test.mjs |
| 4 | Map MSVC, GCC/Clang, Roslyn, javac and tsc diagnostics to local sources | language-provider.test.mjs |
| 5 | Reject traversal, external URLs and non-project frames | language-provider.test.mjs |
| 6 | Launch Python with breakpoint, stack, locals, watch, continue and exit | scripts/qualify-debugpy.py with debugpy 1.8.23 on Linux and Windows via stdio |
| 7 | Bound snapshot reads and keep import precedence | search-perf.test.mjs |
| 8 | Count UTF-8 correctly across buffer boundaries including Tamil and emoji | search-perf.test.mjs |
| 9 | Evict idle project scans and release a disconnected compiler | ram-finish.test.mjs |
| 10 | Preserve encrypted draft selections, focus and older snapshots | session-finish.test.mjs |
| 11 | Restrict a sandbox proposal to a matching approved single preview | workspace-edit-service.test.mjs |
| 12 | Check glass preference defaults and reject unknown settings | glass-finish.test.mjs |

## Windows acceptance

Count these four only after the Windows job passes at the tested revision.

13. Welcome search, keyboard selection and project reopening.
14. Change and reset Glass depth. Inspect welcome-glass.png and tide.png in desktop evidence.
15. Reject a mistyped password, cancel a lock, then lock and reload the saved note. Confirm source navigation and recovery after forced exit.
16. Install, launch and uninstall the packaged application. Verify its SHA-256 against the manifest and installed smoke report. This does not establish publisher identity.

## Open release checks

17. Verify Windows Sandbox on a virtualization-enabled host including disabled network, clipboard, read-only access and cleanup. Extend isolation beyond single JS previews.
18. Exercise GDB and LLDB against real binaries in the installed UI. The Python check above tests the adapter independently.
19. Restore window layout, split views and safe terminal metadata. Never replay arbitrary commands automatically.
20. Qualify the installer and installed executable using an authorized publisher certificate on an isolated signing host.
21. Verify scheduled signed upgrades, rejection and rollback with a live controlled HTTPS feed and two stable signed versions.
22. Measure repeated cold and warm starts, retained memory over long project switching sessions and 100,000-file semantic workloads.
23. Validate managed outbound controls across extensions and agents and use a native secret vault before persistent key storage.
24. Complete high-DPI, screen-reader, disconnected remote workspace and multi-root verification.

## Repeat the performance check

After compiling, run node scripts/benchmark-snapshot.mjs. The same in-memory workload was timed in alternating order on the baseline and updated implementation, with five warmups and 21 measured iterations each. Median time changed from 34.58 ms to 19.80 ms. The counting buffer is now 16 KiB per snapshot, replacing per-file encodings totalling 8,503,512 bytes in this workload. This measures temporary allocations, not total RAM. Desktop samples in performance.json are single-run Electron process working sets, which can double-count shared pages.
