# NEXCODE native-inspired workbench and security follow-up

## Research decisions (25 December 2026)

- Apple's [Dark Mode design guidance](https://developer.apple.com/design/human-interface-guidelines/dark-mode)
  informs the neutral surfaces, consistent light/dark palettes and text contrast.
  NEXCODE uses its own palette, typography fallback and Theia controls rather than
  reproducing a proprietary interface or importing Apple assets.
- [Theia extension mechanisms](https://theia-ide.org/docs/extensions/) distinguish
  compile-time extensions from runtime plugins. The current application composition
  lacks a full executable plugin host; arbitrary VSIX execution is not enabled.
- [Theia workspace trust](https://theia-ide.org/docs/workspace_trust/) distinguishes
  browsing from running project code. NEXCODE now explicitly checks Theia trust
  before custom Agent file changes/checkpoints/tests, Requirements test runs,
  Reality creation/comparison/removal, and deployment actions. This is a frontend
  safety gate, not a standalone backend authentication boundary.
- Checked the actual installed Theia 1.78 MonacoThemingService registerParsedTheme
  implementation. Use the native theme registry instead of overlaying an unrelated
  CSS palette on the editor.

## New features

1. NEXCODE Slate (dark, default for fresh preferences) and Pearl (light).
   Monaco syntax and workbench surfaces are registered as native themes; visual
   theme cards and built-in light, dark and high contrast themes remain available.
   Original palettes, keyboard focus rings and rounded controls, no fake
   operating-system window controls. Existing user-selected settings are preserved.
2. Bounded local security activity history in the user's home directory
   (`.nexcode-audit`), no raw path, source, prompt, credential, or shell command
   fields. The backend records operation IDs, timestamps, actions and outcomes
   for agent applies and secret scans. Security Studio has read-only recent history.
   The file is limited to 256 KiB with one retained rotation; results show 200
   latest entries. This is not tamper-proof, a complete system audit, or an
   enterprise forensic solution.
3. Custom execution trust gates supplement the existing permission dashboard.
   Denied Requirements runs must preserve existing evidence. The user can still
   browse read-only evidence and change appearance in restricted mode.

## Evidence

The previous exact commit 36d412e passed Windows CI run 51763722413, including
production desktop suite, packaging and installation/launch/uninstall. A Windows
installer was uploaded: artifact 17839464674. It does not include the changes
in this follow-up and is not a signed production release.

Local follow-up: TypeScript compile, 102 fixture tests, 4 attendance requirement
selectors (overlap). Added desktop tests for both registered themes, actual
palette switch, audit history redaction, and denied test execution. The updated
desktop application and Windows installer must be qualified on the new commit.

## Remaining high-priority engineering (not complete)

| Area | Next concrete milestone |
| --- | --- |
| LSP | Real server lifecycle, document synchronization, diagnostics, rename, navigation, Python and other language fixtures |
| DAP | Integrated debug adapter, trusted launch, breakpoints, scopes, stepping, cleanup |
| Extensions | Trusted provenance, compatibility, integrity, lifecycle and plugin host policy |
| Agent isolation | OS-enforced worker filesystem/network/process restrictions, task ownership and cancellation |
| Credentials | Theia KeyStore for workspace/provider/endpoint-scoped AI credentials with a Model Studio remove-key action; OS-vault persistence depends on provider availability and may fall back to memory; audit reporting and provider credential rotation remain pending |
| Audit | Additional action coverage, fail-closed trusted-root RPC policy, retention controls and tamper-resistant external export |
| Crash recovery | Durable change journal and restart-safe checkpoint recovery |
| Sign/update | Actual signing certificate, verified update manifest, signed installation, rollback |
| Platform | Requalify Windows after changes; macOS-inspired styling is not macOS platform support |

Do not claim production readiness until these release gates and the broader
requirements in ROADMAP-SECURITY-SPRINT.md are met.
