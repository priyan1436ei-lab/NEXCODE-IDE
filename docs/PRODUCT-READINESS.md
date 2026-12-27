# NEXCODE desktop readiness review

Baseline ae19214. Updated features are scoped to a Windows desktop alpha. The release criteria below describe work that still needs evidence.

## New workflows

1. Open **Project Pulse** from the toolbar or command palette. Check active folder editors, unsaved files, window-wide errors, warnings and terminals, tracked operations and backend process metrics. CPU is a three-second delta relative to one core. The first reading needs two samples. RAM is backend RSS only. Closing the panel stops sampling. **Check Git** inspects one allowed local folder on demand.
2. In **Agent → Project memory**, enter up to 16,384 characters of conventions, decisions or fixes. Append a reviewed plan if useful. Save with a passphrase of at least 12 characters. Lock and reopen with Load memory. **Insert into task** requires confirmation and only edits the prompt. Subsequent requests may send it to the selected provider. Locking does not remove a copy already inserted. Deletion requires the passphrase. No automatic chat recording. Use one window per folder to avoid conflicting writes.
3. In **Languages → Local stack trace**, paste a JavaScript or Python stack trace, then analyze and click a local frame. Hints are deterministic and offline. Up to eight summaries remain in the view. Clear them after use. This does not launch a debug adapter.

## Performance checks

Run npm ci, then node scripts/benchmark-git.mjs and node --expose-gc scripts/benchmark-language.mjs. Use the same scripts against both versions. Compare at least three alternating pairs on the same host. Full desktop startup, search, CPU and working sets are separate Windows measurements in the desktop artifact.

Local Linux development sample, median of three run medians before the final lazy compiler loading change. Git sampled 21 inspections per case after two warmups. TypeScript sampled 50 incremental edits after ten warmups with 25 modules. Timings vary with machine load.

| Measurement | Base | Updated |
|---|---:|---:|
| Clean status, 1,000 tracked files | 52.70 ms | 26.32 ms |
| One modified file | 60.61 ms | 38.78 ms |
| Warm TS edit | 15.79 ms | 8.95 ms |
| Sampled peak JS heap during edits | 108.85 MiB | 125.25 MiB |

Peak heap rose during this workload. Sessions expire after 15 seconds of inactivity. A fresh isolated Node process importing the backend analysis module after deferring compiler initialization used 7.5 MiB after forced GC versus 22.6 MiB before. This shifts some work to first use. Neither measurement represents whole-app memory.

## Coverage and launch gates

| Area | Present | Remaining acceptance work |
|---|---|---|
| Security | Encrypted notes and recovery, managed network checks, restricted edits and audit trail | Confine every child process and plugin with OS policies, audit outbound traffic, encrypt checkpoints, verify revocation in flight |
| Debugging | JS/TS checks, local stack navigation, separate Node inspector test | Integrated DAP launch, breakpoints, watch, variable stepping and stop cleanup per language |
| Agent | Review, staged permission checks, role workflows and isolated Git worktrees | Independent supervised workers, repository index, resumable sessions, multi-file conflict resolution |
| Terminal | Windows profiles, multiple sessions and real commands | Restricted process trees, safe failure explanation, history retention controls |
| Extensions | Offline discovery, Open VSX and install prompts | Publisher trust, approved versions, dependency review and per-extension execution isolation |
| Git | Status, patch navigation, stage, commit, branches and conflicts | Credential-vault integration, remote synchronization, PR workflow and rollback drills |
| Testing | Test Explorer, declared execution and evidence | Generate reviewed tests, coverage display, single-case reruns and integration environments |
| Data | SQLite and API tools | PostgreSQL, MySQL and MongoDB drivers, per-connection authorization and rollback tests |
| Dashboard | Project Pulse | Build history, per-agent CPU attribution, trend data and recent project switching |
| Remote and recovery | Local snapshots and encrypted buffer recovery | Crash injection, unsaved untitled buffers, full session restore, trusted preview isolation and remote workspaces |

### Signed Windows qualification

On a dedicated trusted Windows runner use PowerShell 7 from the repository root. Supply WIN_CSC_LINK as an absolute local path to an authorized certificate, WIN_CSC_KEY_PASSWORD via protected secrets and NEXCODE_SIGNER_THUMBPRINT from an independent publisher record. Run ./scripts/qualify-signed.ps1 only on reviewed code with trusted dependencies. Never put signing keys in a pull request job. The script checks the packaged executable and requires a pinned valid installer signature before running installation smoke checks. Do not distribute unsigned CI artifacts as production installers. Certificate provisioning and signed update rollback remain unverified.

### Design references

- [Electron performance](https://www.electronjs.org/docs/latest/tutorial/performance) informed deferred loading and measurement.
- [Git status](https://git-scm.com/docs/git-status) describes porcelain, NUL-delimited paths and optional lock avoidance.
- [VS Code agent architecture](https://code.visualstudio.com/blogs/2026/10/28/vscode-wrapped/) distinguishes independent agent processes and worktree isolation. NEXCODE's role passes alone do not provide that boundary.
- [JetBrains release notes](https://www.jetbrains.com/idea/whatsnew/) were checked, but detailed version-specific agent claims could not be verified from the accessible page.
- [Windows signing](https://www.electron.build/docs/features/code-signing/) describes the certificate setup for electron-builder.

## Integrated desktop checks

- Project Pulse shows elapsed seconds for the first six active operations and a count for the rest. Recent operations retains the last 12 completion times for this window. Finished means the handler returned, including handlers that display an application error. Rejected means it threw. Neither label certifies a successful build or test. Only tool labels and timing are kept in memory. Clear history removes these rows. Root or trust changes also discard them.
- The burst test registers 10,000 tracking entries. It checks display bounds and isolation, without launching 10,000 processes.
- The combined profile smoke test applies the Large project preset, captures a Focus profile, saves and reloads a draft, then rejects an insecure sync URL. See [workflow verification](WORKFLOW-VERIFICATION.md) for adapter, WSL and network prerequisites. Live account sync, native debuggers and OS process isolation still require separate testing.
