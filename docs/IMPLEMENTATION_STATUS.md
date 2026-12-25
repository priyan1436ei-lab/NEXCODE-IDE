# NEXCODE Implementation Status

This matrix distinguishes implemented vertical slices, direct evidence,
experimental coverage, and external gates. It does not declare the full
release complete.

| Phase | State | Implemented evidence | Remaining gate |
|---|---|---|---|
| 1 Research and foundation | In progress | Theia/Electron starter, fixture evidence, threat model, CI and release scripts | Clean-machine Windows support, license review, advisories, signable installer |
| 2 Desktop IDE | In progress | Welcome, workspace, Explorer, editor, search, terminal, settings, native Git service, branch listing/creation/switching/safe deletion, status, per-file staged/unstaged diff review, confirmed stage/unstage and staged-only commits, conflict detection, manual file opening and checkpointed merge-side resolution | Real OS picker, clean offline startup and resolution workflows for non-merge conflicts |
| 3 Language intelligence | In progress | Accurate support matrix, real bounded TS/JS snapshot compiler diagnostics, hover, definitions and completion, Node Inspector protocol qualification | Integrated LSP, live editor diagnostics, DAP and multi-language journeys |
| 4 Universal AI gateway | In progress | Ollama, OpenAI-compatible, Gemini, and native Anthropic/Claude model discovery and chat; cancellable model discovery and generation; streamed plans and validated structured file proposals; credential-free saved model selection for Agent Studio; HTTPS enforcement for remote API keys; session-only credentials | Additional provider-specific adapters, OS credential vault and token accounting |
| 5 Agent engine | In progress | Cancellable streamed provider planning and file-change requests, sequential coordinator workflow across Architect/Developer/Testing/Security/Reviewer with prior-role context, ten selectable role-focused prompts, configurable 5–600 second generation timeouts, Model Studio selection loading, bounded multi-file edit previews, explicit apply approval, pre-edit checkpoints and evidence-producing test runs | Independent worker processes, file ownership/concurrency controls, and broader recovery hardening |
| 6 Requirements and evidence | Implemented vertical slice | Requirement create/edit/delete, manifest parsing, hash status, unified Node test execution evidence, stale invalidation, archived prior runs and history view, revision/environment metadata and source/test links | Generic test-framework adapters and additional provenance/attestation validation |
| 7 Architecture | Implemented vertical slice | 2D manifest topology, bounded TypeScript/JavaScript AST-relative import traversal, live invalidation, and per-project counts for analyzed/missing/capped files and resolved/unresolved/capped imports | Alias resolution, more language parsers and desktop graph validation |
| 8 Design | Implemented vertical slice | Opaque-origin sandboxed loopback preview and opt-in component metadata bridge | Verified source mapping, screenshot-assisted generation and desktop smoke validation |
| 9 Parallel Reality | Implemented vertical slice | Unique retained detached Git worktrees pinned to one captured commit, shared Node test execution, recorded command/runtime/OS/architecture provenance, retained edited-worktree re-comparison and test-file hashes, preflight name validation, and confirmed clean-worktree cleanup | Reproducible benchmark protocol, full input fingerprint, coordinated alternative editing, and UI automation |
| 10 API and database | In progress | API request view with cancellation, timeout and bounded response inspection, workspace-scoped saved endpoint templates that omit query/headers/body, SQLite backend with conservative mutation approval and engine authorizer, and Electron query smoke | PostgreSQL/MySQL/MongoDB adapters and broader API collection workflows |
| 11 Security and recovery | In progress | Permission dashboard, bounded guarded checkpoints, and Security Studio secret scanning that reports redacted file/line/rule findings and fails visibly on unreadable paths | Additional race, traversal and adversarial IPC tests, dependency auditing, and renderer hardening |
| 12 Deployment and release | In progress | Local/Docker commands, NSIS config, release manifest, native Windows rebuild baseline and new install/launch/uninstall qualification gate | Exact-revision Windows smoke and installer qualification, signature, update and clean-machine validation |

See [current validation and release blockers](VALIDATION-2026-12-25.md) for observed test results, limitations, and gate checklist.

See [hardening milestone](HARDENING-MILESTONE-2026-12-25.md) for the additional language, debugger, audit, benchmark and installer gates.
