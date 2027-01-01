# Workbench review and Windows checks

The Windows desktop screenshots for run 102 were the visual baseline. The follow-up browser run used the attendance project with a 1440 × 900 window, a 226 px sidebar and the same Monaco grammar resolver as the Electron application.

| View | Observed issue | Change and reproduction |
| --- | --- | --- |
| Languages | Five columns extended 96 px beyond the sidebar | Open Tools → Languages. Below 400 px the table shows a labeled group per language. |
| Requirements | Card actions overflowed by 67 px | Open Tools → Requirements and expand the test list. Buttons wrap and the filter label fits. |
| Architecture | The graph extended 506 px beyond the sidebar | Open Tools → Architecture in a fresh layout. The graph uses an editor tab and has its own scroll region for small splits. |
| Settings and Permissions | A panel could become visible without accepting focus | Open each twice from Tools, then use Tab. The launcher reveals existing views. Pinned toolbar shortcuts retain their toggle behavior. |
| Project Pulse | Old readings could appear current during a stalled call | Check connection state, uptime, heap, RSS and CPU. A delayed sample clears the two old readings after six seconds. |
| Run and Python setup | Restricted mode could end an action silently | Use a saved file in a restricted project. An explanation should appear without running the command. |

## Design references and remaining checks

- [VS Code layout](https://code.visualstudio.com/docs/editing/getting-started/userinterface) informed the division between narrow navigation and broad editor content. Check restored layouts on mixed-DPI Windows monitors.
- [JetBrains search](https://www.jetbrains.com/help/idea/searching-everywhere.html) informed the filtered tool list. File and symbol lookup still use the editor commands.
- [W3C status feedback](https://www.w3.org/WAI/WCAG21/Understanding/status-messages) informed the live filter message. Check announcements with Windows Narrator.
- [Theia extension model](https://theia-ide.org/docs/extensions/) distinguishes built-in contributions from runtime extensions. Run real extension update and uninstall checks separately from tool navigation.

Passing a navigation test does not verify a remote service. AI providers, production deployment and external databases need independent integration tests with suitable test accounts.

## Follow-up after Windows build 106

- The Tools screenshot showed settings text through the overlay. Dim and blur the background in glass mode. Keep quiet and solid modes inexpensive. Search by task as well as name, including “local preview” and “fonts”. Test arrow keys, Enter, Tab and Escape. See [JetBrains search](https://www.jetbrains.com/help/idea/searching-everywhere.html) and [modal keyboard behavior](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
- Pinned shortcuts now bring an existing view to the front. Click Git twice and verify keyboard focus remains in Git. Use the sidebar control to collapse it.
- The restored Design tab showed a white rectangle with no application running. Start with instructions, hide the inactive frame, and only enable Stop and viewport sizes after accepting the URL. Verify a real button inside the frame and its bridge response, then stop it. A frame load event cannot prove that an app responded. See [MDN iframe events](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe#error_and_load_event_behavior).
- Pulse reports elapsed RPC time and the delay before a single backend setImmediate callback. These are instantaneous readings, not a sustained performance benchmark.
- Further release checks include extension compatibility across upgrades, multi-monitor scaling, Windows Narrator and code signing.

## Windows follow-up after build 108

| Workflow | Baseline | Check |
| --- | --- | --- |
| Extension discovery | The topic catalog did not show what the plugin host loaded. The settings underneath remained legible. | Switch to Installed, filter by identifier or version and clear. Check that no registry controls are shown in this mode. A disabled or unloaded extension may be absent. |
| Registry navigation | While policy and registry lookup ran, repeated clicks had no feedback. | Check progress, cancel the confirmation and retry. Offline filter text is never the registry query. |
| Git review | A path on page two required paging through files. | Search 105 paths, press Enter for the matching diff, clear the field and check page two. Filtering leaves staged content intact. |
| Commit preparation | A fully staged change could leave the summary showing only an empty working diff. | Inspect before the first commit, then stage one file while modifying a second. Check the two summaries independently. |

[VS Code extension filtering](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace) informed the distinction between catalog topics and local extensions. The local list uses Theia plugin metadata and makes no install or compatibility claim. [Git diff documentation](https://git-scm.com/docs/git-diff) defines the cached comparison used for staged statistics, including an unborn HEAD.

Next checks include real third-party extension upgrades, disabled-extension visibility, screen-reader navigation and signed installer verification.

## Personalization and permission review after build 120

| User task | How to verify | Scope |
| --- | --- | --- |
| Return to a preferred layout | In a Glass theme choose Lagoon, change text and motion, Save my look, select Graphite and Apply my look. | One device-local slot. The selected theme, commands, tokens and permissions are separate. |
| Review permanent grants | In Permissions cancel an Allow prompt, then accept it. Change Allow to Ask and check earlier denials. | Applies to participating NEXCODE actions. Deny all writes eight denials together. It cannot shut down processes already running or isolate extensions. |
| Inspect secrets | Select Ask for workspace reads. Cancel a scan, then approve it. Verify the matched text stays hidden. Change access and ensure prior results disappear. | Heuristic scan of the first root. Late results are discarded when the policy changes. |
| Navigate on a small display | Open a folder, inspect toolbar buttons and tabs, then exercise Git, search, tests and the preview. | Test compact and comfortable separately. |

### Remaining product gaps

1. Before production deployment, enforce workspace boundaries in native services and isolate third-party extension execution. Review outbound permissions per destination, checkpoint encryption and signed update rollback.
2. Exercise debugging with real breakpoints, locals and stepping across language adapters. Check extension installation, disabling, upgrade and removal with a controlled test registry.
3. Check high-DPI mixed displays, Narrator, forced colors and keyboard-only navigation. Measure startup and memory on physical low-memory Windows hardware.
