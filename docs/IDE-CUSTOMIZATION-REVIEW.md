# NEXCODE engineering review · 26 December 2026

## What makes an IDE usable?

A developer should be able to open an unfamiliar folder without running it, navigate and edit source, inspect diagnostics, run a chosen task, debug, review the resulting diff and recover from a mistake. These steps share one workspace, editor state and security model. An installed panel alone is insufficient evidence that a workflow works.

## Customizing NEXCODE

1. With a NEXCODE theme active, choose **Customize workspace toolbar**. Pin any of 13 views and choose compact or comfortable spacing. Search, customization and Settings remain available. Reset toolbar restores Git, Agent and Requirements.
2. Open **Toggle NEXCODE Settings** from the command palette. Filter the 16 **Editor behavior** controls by name or preference key. Each change writes one user preference. Reset removes that override. Workspace and language-specific settings can take precedence.
3. Under **Workbench profiles**, load a preset or capture current settings. Edit the draft, enter a name under **My profiles** and choose **Save draft locally**. Save up to 20 profiles. Loading a draft does not apply it. Review the JSON and choose **Apply profile**. Replacing, deleting and applying require confirmation.
4. Copy the validated draft JSON to transfer the 11 portable fields. The toolbar, the 16 independent controls, Glass preferences, icon overrides, credentials, permissions, plugins and shell commands are outside this profile format. Local browser storage is neither a backup nor a secret vault.

## Source comparison and implementation map

| Primary source inspected | Lesson and NEXCODE decision | Check |
| --- | --- | --- |
| [Code OSS profile service](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/userDataProfile/common/userDataProfile.ts) and [profiles](https://code.visualstudio.com/docs/configure/profiles) | Separate creating, loading and applying. saved-profiles.ts stores named drafts. workbench-profile.ts validates portable fields. | An invalid import or declined replacement must leave existing preferences intact. |
| [VS Code configuration](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/configuration/common/configuration.ts) and [setting scopes](https://code.visualstudio.com/docs/configure/settings) | settings-widget.ts uses PreferenceScope.User for explicit changes. The profile apply loop records prior values for rollback. | Reset one option without changing neighboring keys. Check overrides in a workspace. |
| [VS Code trust management](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/workspaces/common/workspaceTrust.ts) | Keep trust decisions independent of appearance data. Store only allowlisted shortcut IDs. | Reject arbitrary commands and unsafe import values. |
| [Theia shell](https://github.com/eclipse-theia/theia/blob/master/packages/core/src/browser/shell/view-contribution.ts) and [architecture](https://theia-ide.org/docs/architecture/) | The toolbar dispatches existing view commands. Theia manages shell layout and frontend/backend communication. | Open a hidden tool from View and check keyboard focus after closing customization. |
| [Cursor shadow workspaces](https://cursor.com/en-US/blog/shadow-workspace) | Cursor describes isolated speculative editing. NEXCODE currently uses explicit compiler snapshots, reviewed edits and Git worktrees. No private Cursor implementation was used. | Test unsaved edits and overlapping agent changes. A worktree alone provides no OS isolation. |
| [Language server guide](https://code.visualstudio.com/api/language-extensions/language-server-extension-guide) and [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/overview) | Keep syntax, language analysis, runtime and debugging separate. Monaco colors text. Language servers and debug adapters supply distinct capabilities. | For each supported toolchain verify completion, rename, build, breakpoint, step, local variables and stop. |

## Security and release priorities

1. **Execution boundaries.** The backend must authorize each filesystem, shell and network operation independently. Current review records expire after ten minutes. Environment filtering helps avoid accidental token inheritance. Tests still execute under the user's account. Add OS process isolation, bounded resources and cancellation of process trees before autonomous execution.
2. **Extensions and secrets.** Review privileged IPC against the [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security). Verify sender, workspace, operation and argument shape before performing it. UI confirmation alone cannot constrain extension code. Keep provider credentials in OS-backed storage. Test offline catalog behavior and extension removal.
3. **Evidence.** The current bounded audit history includes agent edits and secret scans. Extend coverage to consent decisions, execution and installation without logging source, keys or command contents. Verify signed releases and update rollback. Review packages without license metadata.
4. **Performance.** Run multiple identical fresh and warm sessions on the same machine. Compare median and tail latency for 5k, 50k and 100k files. Count external workers separately and measure memory after close. Current Electron working-set sums may double-count shared pages. A single CI run cannot rank IDEs.

## Verification

Run npm ci, npm run test:fixture, npm run verify:fixture and npm run test:desktop:production on Windows. Inspect the desktop evidence artifact for the Glass and toolbar screenshots. Review the profile and toolbar unit tests alongside the interactive Settings test. These checks do not establish parity with another IDE or certify a production release.
