# Glass desktop and safety checks

In NEXCODE Settings select Glass Dawn or Midnight. Change lighting (Aurora, Tide, Ember or Neutral), shape, accent, material, motion and Agent typography. The material can be solid. Reset restores defaults. Glass controls are local to this device.

Encrypted recovery preserves the primary selection and active editor when each snapshot is written. Restore opens unsaved copies and leaves disk files untouched. Older backups still work. Cursor-only changes do not trigger an automatic save. This does not restore terminal processes, split geometry, or credentials.

## Single proposal preview

In Agent Studio, review a single self-contained JavaScript proposal before applying. Choose Preview in Windows Sandbox. The machine needs the Windows Sandbox optional feature, Windows on C: and a system Node installation in C:\Program Files\nodejs. Review requires trust and confirmation. The sandbox receives a read-only temporary copy of Node and the proposal. Network, clipboard, printer, audio and video input and vGPU are disabled. View output in the guest and close the guest. No results are imported. A launcher exit does not confirm that the proposal passed. A host crash can leave staging data in the user's temporary directory. Do not preview sensitive content.

This path does not sandbox the IDE, third-party extensions, agent planning requests or normal Run Declared Tests. Verify on a virtualization-capable Windows host before relying on guest isolation. See [Microsoft sandbox configuration](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file).

## Managed stable updates

Alpha installers cannot enroll. On an isolated signing host use PowerShell 7, a stable numeric version and an authorized signing certificate as described in PRODUCT-READINESS.md. The signed gate checks both the installer and installed executable before launch. Publish only the qualified manifest and installer in a managed HTTPS directory. Test upgrade and rollback on a disposable Windows image first.

For managed per-user installations deploy the reviewed register-updates.ps1, update-windows.ps1 and update-policy.ps1 in an administrator-controlled Program Files directory. Invoke register-updates.ps1 with -Publisher (independently verified certificate thumbprint), -InstalledExe, -PreviousInstaller (matching current signed version) and -Feed (HTTPS directory ending in slash). Confirm only if daily unattended installation is intended. The limited task runs at 10am when logged in and skips running IDEs. It caches verified installers under LocalAppData/NEXCODE/VerifiedInstallers. Remove the task using Unregister-ScheduledTask -TaskName 'NEXCODE Verified Updates'. Certificate rotations need fresh enrollment. No task is registered by the alpha installer.

Run scripts/test-update-policy.ps1 on Windows to check policy rejection and PowerShell parsing. These tests don't replace real publisher, rollback or scheduled-task tests. Never place a signing key or password in source control.
