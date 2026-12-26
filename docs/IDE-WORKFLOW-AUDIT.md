# NEXCODE developer workflow review

Baseline reviewed on 25 December 2026 at 269794c. This review covers the Theia desktop app and the new Languages changes. A checked-in contribution alone does not establish runtime support.

## How to use the new navigation

Open one project folder. In View → Languages, enter main.ts followed by model.ts on a separate line. For the example below use offset 47, the start of the second total in main.ts. Select Analyze saved sources. Filter by function total to find the implementation. Select a result to open its line and column. The same view lists diagnostics, definitions and references.

    // main.ts (enter only the next line)
    import { total } from './model'; const value = total('wrong');

    // model.ts
    export function total(value: number) { return value + 1; }

Change 'wrong' to 2, save, and analyze again. TS2345 should disappear. References use compiler symbol identity, so an unrelated total in a different module should stay out of the results. The outline still lists both declarations. The service accepts up to 64 files and 1 MiB, and limits the outline to 300 entries and references to 500. Unsaved buffers, project dependencies and tsconfig aliases are outside this snapshot. Save first. Reanalyze if the selected source changes.

## Workflow findings and acceptance tests

| Developer task | Existing implementation | Next engineering test |
| --- | --- | --- |
| Start or resume | WelcomeWidget, recent projects, folder picker, workspace trust | Reopen two same-named folders and check the correct root and previous tabs |
| Write and navigate | Monaco, language analysis, definition/usage links, symbol filter | Synchronize unsaved buffers and discard old document versions before live editor navigation |
| Search and replace | Theia workspace search and save to disk journey | Verify named file, open match, edit and read back on Windows, including Unicode paths |
| Refactor | Human-reviewed file proposals and checkpoints | Preview compiler rename across imports, reject collisions and preserve unrelated symbols |
| Debug | Standalone Node Inspector qualification script | Integrate adapter sessions, breakpoints, variables, source maps and stop cleanup |
| Test | Declared Node selectors, cancellation and saved evidence | Discover suites, run a single failed case, jump to assertion and show actual coverage |
| Explain impact | Architecture import graph and requirement links | Change a shared helper and invalidate dependent evidence |
| Collaborate | Local Git staging, commit, branches and conflicts | Verify fetch, pull, push and rejected updates in disposable remotes |
| Use AI | Provider discovery, role planning, streaming, edit reviews | Verify cancellation and isolate worker access to files, processes and network |
| Inspect services | HTTP requests, SQLite inspection and approved changes | Correlate a synthetic API request with database counts and rollback |
| Extend safely | Compile-time Theia contributions | Qualify a runtime host, publisher checks, per-extension permissions and removal |
| Recover and distribute | Checkpoints, Windows packaging, installed smoke, optional signature check | Simulate interrupted writes and verify signed upgrades and rollback |

## Design references

- [Code navigation](https://code.visualstudio.com/docs/editing/editingevolved) informed the distinction between declaration lookup, references and the symbol outline.
- [Testing](https://code.visualstudio.com/docs/debugtest/testing) provides a checklist for discovery, execution, debugging and coverage.
- [Theia workspace trust](https://theia-ide.org/docs/workspace_trust/) guides the separation between reading sources and running project code.
- [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/overview) describes the separate client and adapter responsibilities.

## Windows evidence

[PR 6 run](https://github.com/priyan1436ei-lab/NEXCODE-IDE/actions/runs/51788511342) failed while waiting for search-sample.txt. The bundled ripgrep preflight succeeded. This narrows the failure to a later stage but does not identify its root cause. The revised test waits for the named workspace, types through the real key events used by Theia and asserts the query. It retains the disk assertion. A fresh Windows run is required before declaring the issue fixed.
