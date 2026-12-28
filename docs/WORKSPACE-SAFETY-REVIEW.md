# NEXCODE desktop workflow review

Base revision `d8bf09c58b0e6417430d184a55579ec373546adc`. The table records failure paths identified by source review and the regression checks to use. Windows CI evidence belongs to the individual pull request run. A passing build alone cannot qualify a release.

## Changes and ways to verify them

| Priority | Prior failure path and location | Expected behavior after the change | Evidence |
|---|---|---|---|
| P0 | A closed rename target changes after indexing but before the file watcher refreshes. The old check covered only open Monaco models in project-tools.ts. | Reread distinct closed targets before returning edits. Block missing, nonregular or changed targets and invalidate the cache. | tests/project-tools.test.mjs tests changed contents, duplicate paths and traversal. External changes between validation and application remain possible. |
| P0 | PermissionService only signalled writes made in its own window. ProfileSync and DesignWidget lacked the explicit managed policy check used by API Studio. | Check policy before fetching a profile or loading a preview. Change a permission from a second same-origin window and confirm the first window cancels relevant work. | tests/workbench-profile.test.mjs covers blocked transfers and policy lookup cancellation. Two-window propagation and preview policy need a managed desktop check. |
| P1 | Unsaved imported files could change after a request began. Only the requesting model version was checked. | Reject responses when an open source changes or closes. Do not organize imports on a background editor after switching tabs. | tests/project-tools.test.mjs checks overlay membership and content changes. |
| P1 | Two overlapping Git diff reads shared an action id. The selected row had no persistent state. | The newest diff request wins. Staged and unstaged rows are distinguishable by keyboard and selection highlight. | tests/desktop-welcome.test.mjs checks the selected row on the editor journey. Repeat with slow storage. |
| P1 | API results survived an endpoint change. A late cancellation could reset the next request's controls. | Editing method, URL, headers or body clears results and invalidates the active request. Loading a saved request must respect intervening edits. | Windows desktop test changes URL during a delayed response, resends and cancels. Cancellation cannot undo server-side actions. |
| P1 | Language server disposal could race startup in extension.js. | On workspace folder changes or trust revocation, drain startup and dispose before replacement. | tests/project-tools.test.mjs uses deferred startup, repeated stops and stale generations. A hung third-party initialization still needs process supervision. |
| P1 | Recovery tracked the primary write but left encryption and history rotation outside its pending promise. | Serialize automatic snapshot operations and recheck workspace state before deleting history slots. | Existing encryption and desktop restore checks. A forced OS crash while writing remains untested. |

## Remaining release gates

1. **P0, data integrity and security.** Add crash-consistent write and restart tests, per-process isolation for untrusted extensions and agents, and a native vault requirement for persistent secrets. Check the full outbound traffic policy on a managed machine. Verify publisher identity, a signed upgrade, rejection of a modified artifact and rollback on a clean Windows image.
2. **P1, coding workflows.** Run each external language server and debugger against real projects, including cancellation, breakpoints, watch and reconnect. Verify project references, aliases and dependency-aware rename beyond the bounded snapshot. Measure 100,000-file semantic workloads separately from path indexing. Validate multi-root Git and remote identity handling.
3. **P1, remote and data workflows.** Test an actual HTTPS profile store with competing clients, SSH and WSL execution hosts, and container reconnection. Database tools need separate PostgreSQL, MySQL and MongoDB connections, scoped credentials, transaction support where available and audited writes.
4. **P2, usability and endurance.** Exercise high DPI monitor switching, screen readers, keyboard-only flows and long editing sessions. Track retained heap and orphaned processes over repeated project switches. Repeat under slow disks and disconnected networks.

## Review references

- [Workspace Trust extension guidance](https://code.visualstudio.com/api/extension-guides/workspace-trust)
- [Electron security checklist](https://www.electronjs.org/docs/latest/tutorial/security)
- [Language server integration guide](https://code.visualstudio.com/api/language-extensions/language-server-extension-guide)
