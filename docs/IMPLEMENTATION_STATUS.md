# NEXCODE Implementation Status

This matrix distinguishes implemented vertical slices, direct evidence,
experimental coverage, and external gates. It does not declare the full
release complete.

| Phase | State | Implemented evidence | Remaining gate |
|---|---|---|---|
| 1 Research and foundation | In progress | Theia/Electron starter, fixture evidence, threat model, CI and release scripts | Clean-machine Windows support, license review, advisories, signable installer |
| 2 | Desktop IDE | In progress | Welcome, workspace, Explorer, editor, search, terminal, settings, native Git service, branch listing/creation/switching/safe deletion, status, per-file staged/unstaged diff review, confirmed stage/unstage and staged-only commits, conflict detection, manual file opening and checkpointed merge-side resolution | Real OS picker, clean offline startup and resolution workflows for non-merge conflicts |
| 3 Language intelligence | In progress | Initial TypeScript/JavaScript/JSON/Markdown support matrix | Representative LSP completion/diagnostics/formatting and DAP journeys |
| 4 Universal AI gateway | In progress | Ollama, OpenAI-compatible, Gemini, and native Anthropic/Claude model discovery and chat; cancellable model discovery and generation; streamed plans and validated structured file proposals; credential-free saved model selection for Agent Studio; HTTPS enforcement for remote API keys; session-only credentials | Additional provider-specific adapters, OS credential vault and token accounting |
| 5 Agent engine | In progress | Cancellable streamed provider planning and file-change requests, sequential coordinator workflow across Architect/Developer/Testing/Security/Reviewer with prior-role context, ten selectable role-focused prompts, configurable 5–600 second generation timeouts, Model Studio selection loading, bounded multi-file edit previews, explicit apply approval, pre-edit checkpoints and evidence-producing test runs | Independent worker processes, file ownership/concurrency controls, and broader recovery hardening |
| 6 Requirements and evidence | Implemented vertical slice | Requirement create/edit/delete, manifest parsing, hash status, Node test execution evidence, stale invalidation and source/test links | Generic test-framework adapters and signed attestations |
| 7 Architecture | Implemented vertical slice | 2D manifest topology, bounded relative-import inference, live invalidation, and per-project counts for analyzed/missing/capped files and resolved/unresolved/capped imports | Language-aware/transitive graph extraction and coverage from syntax-aware parsers |
| 8 Design | Implemented vertical slice | Sandbox loopback-only local preview | Component selection and screenshot-assisted generation |
| 9 Parallel Reality | Implemented vertical slice | Unique retained detached Git worktrees pinned to one captured commit, shared Node test execution, recorded command/runtime/OS/architecture provenance, preflight name validation, and confirmed clean-worktree cleanup | Reproducible benchmark protocol, coordinated alternative editing, and UI automation |
| 10 API and database | In progress | API request view with cancellation, workspace-scoped saved endpoint templates that omit query/headers/body, SQLite backend with conservative mutation approval, and Electron query smoke | PostgreSQL/MySQL/MongoDB adapters and broader API collection workflows |
| 11 Security and recovery | In progress | Permission dashboard, checkpoints, and Security Studio secret scanning that reports redacted file/line/rule findings and fails visibly on unreadable paths | Symlink/traversal/adversarial IPC tests, dependency auditing, and renderer hardening |
| 12 Deployment and release | In progress | Local/Docker commands, NSIS config and release manifest generation | Visual Studio native rebuild, signed installer, update/uninstall and clean-machine qualification |
