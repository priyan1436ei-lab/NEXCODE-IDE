# NEXCODE roadmap security sprint (2026-12-25)

The 31-page development roadmap is a multi-sprint plan, not a completed
production release. This branch includes the previously local language,
search diagnosis, dependency and Windows installer qualification changes,
plus new review-integrity controls.

## Implemented and tested locally

- Backend retains a bounded, short-lived digest of each reviewed file batch.
  Applying a different payload, a review from another root, a fabricated
  preview, or a consumed review is rejected. Per-target ownership protects
  simultaneous NEXCODE agent applies. A rollback refuses to overwrite
  a later external edit. Root changes invalidate the Agent Studio preview
  and cancel outstanding model requests. This is not a general RPC
  authentication or OS isolation boundary.
- Agent edit paths reject common credential stores, dependency folders,
  private-key files and Windows device names; model JSON rejects unrelated
  action fields. Human preview and approval remain mandatory. These rules
  mitigate unauthorized tool use, not all prompt injection or secret leaks.
- Reality subprocesses now use the same allowlisted environment as requirement
  tests. Actual synthetic credential regression runs a child process.
  Worktrees and environment filtering are not OS sandboxes.
- Windows installer qualification checks the Authenticode result before
  launching. Unsigned alpha builds may run smoke tests; a release owner can
  enable `NEXCODE_REQUIRE_SIGNED=1` and supply the independently verified
  `NEXCODE_SIGNER_THUMBPRINT` to require the intended valid signature.
  No publisher certificate, actual signing, automatic update mechanism or
  physical Windows test is supplied by this change.

## Remaining roadmap gates

| Area | Status / next gate |
| --- | --- |
| Workspace search | Production selector and diagnostics revised; Windows rerun required |
| Workbench, Git, evidence, API/DB, architecture, design | Existing functions and tests; remaining detailed roadmap journeys incomplete |
| Git remotes | Confirmed fetch-all, selected-remote branch and tag publishing, configured Git push target, clean fast-forward-only pull, bounded read-only HEAD reflog and guarded stash/apply workflows implemented; upstream ahead/behind state is visible; divergence, local-change, branch/tag-publishing and stash regressions pass in disposable repositories; live-host authentication and remote conflict/recovery UX remain pending |
| TypeScript and JavaScript | Bundled local TypeScript LSP and protocol qualification; full desktop project journeys pending |
| Multilingual LSP | Bundled Pyright and TypeScript/JavaScript stdio qualification for unsaved diagnostics, completion, cross-file definition/references, hover, local rename and diagnostic clearing; TypeScript formatting and tsconfig/jsconfig `paths` alias qualification, plus running/starting/stopped status-bar qualification; extension launch/restart/stop configuration qualification for both; bundler-specific aliases, external server compatibility and full GUI journeys pending |
| DAP | Node Inspector and debugpy stdio protocol qualification; Python PATH and debugpy import preflight plus native GDB/LLDB PATH checks; full desktop debugging and native adapter journeys pending |
| Agent isolation | Review ownership and filtered processes; OS-enforced isolation and worker lifecycle pending |
| Permissions | Backend edit review binding; broader trusted-root, shell/network authorization and RPC identity pending |
| Credentials | Theia KeyStore is used for AI provider credentials, scoped by workspace/provider/endpoint; the OS-backed provider may fall back to in-memory storage when unavailable; comprehensive log redaction and audit reporting remain pending |
| Prompt injection | Strict edit schema, protected paths, preview, and AI planning/model discovery gated on workspace trust; dedicated adversarial evaluation pending |
| Extension management | Executable plugin installation remains disabled; package integrity and permissions pending |
| Security audit | Regression tests; durable, redacted audit journal and security review pending |
| Recovery | Existing checkpoints and guarded rollback; crash journal and restart recovery pending |
| Windows installation | CI script; exact new commit Windows qualification pending |
| Signing and updates | Signature verification gate; certificate-backed signing and secure updater pending |
| Live providers / realtime | Existing streaming; live credentialed tests and full event registry pending |

Do not merge this as a production release before Windows production desktop,
installation, and uninstall qualification pass and the outstanding release
gates are addressed. A valid signature is not a substitute for security
review. Run unit tests with `npm run prepare --workspace=nexcode` followed
by `npm run test:fixture` and `npm run verify:fixture`.
