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
