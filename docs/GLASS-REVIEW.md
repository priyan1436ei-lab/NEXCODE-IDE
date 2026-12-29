# Glass workbench review

## What was exercised

The browser test used a local Theia backend, Chromium and a copy of the attendance fixture. The browser target shared the desktop Monaco grammar resolution plugin. Screens were inspected after keyboard and pointer actions. No desktop installer was produced.

- The Settings gallery now uses three, two or one column based on its container. Try opening Explorer next to Settings, then split the editor.
- Settings → Liquid Glass now controls floating, classic or underlined tabs, surface highlights and motion timing. Reduced motion and Quiet mode take priority over the requested timing.
- In Welcome, shrink the editor with Explorer open. At the narrowest widths the action icons retain their button labels and tooltips. Check the recent filter, Escape, and the three shortcuts with keyboard focus.
- The extension catalog lists offline search topics. A search topic is not an installed package. The separate plugin-host run used six locally authored command extensions reporting language, line count, workspace, visible editors, line endings and API version. It did not verify an external publisher or download.
- The existing Rust ripgrep path is used by workspace search. No speedup or Windows RAM result is claimed.

## Remaining desktop work in priority order

1. On Windows, exercise cold start, reopening a saved layout and switching monitors at 100%, 125%, 150% and 200% scale. Check the title bar, keyboard focus, high contrast and transparency settings. The current glass is composited inside the workbench.
2. Use a disposable workspace to check installation, activation, update, disable, reload and uninstall for pinned versions of real Open VSX packages. Include language, formatter, debugger, icon and theme packages. Compare diagnostics and startup times with extensions disabled. See [Theia's installation guide](https://theia-ide.org/docs/user_install_vscode_extensions/) and [extension integration testing](https://code.visualstudio.com/api/working-with-extensions/testing-extension).
3. Evaluate per-project layout presets for terminal placement, sidebar visibility and pinned tools. Check that restoring a missing monitor or removed extension leaves all views reachable. Compare [custom layout controls](https://code.visualstudio.com/docs/configure/custom-layout).
4. Measure input delay, search cancellation and memory with a large repository and multiple terminals in Quiet and Deep modes before changing the native search pipeline. Repeat with the OS motion setting enabled and disabled using [W3C C39](https://www.w3.org/WAI/WCAG22/Techniques/css/C39).
