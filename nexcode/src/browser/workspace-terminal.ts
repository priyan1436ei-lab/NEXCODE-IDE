import { injectable, inject } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { isWindows } from '@theia/core/lib/common/os';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { WorkspaceSession } from './workspace-session';
import { PermissionService } from './permission-service';

@injectable()
export class WorkspaceTerminal implements CommandContribution {
    constructor(@inject(TerminalService) private terminals: TerminalService,
        @inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(WorkspaceTrustService) private trust: WorkspaceTrustService,
        @inject(WorkspaceSession) private session: WorkspaceSession,
        @inject(PermissionService) private permissions: PermissionService,
        @inject(MessageService) private messages: MessageService) {}

    registerCommands(commands: CommandRegistry): void {
        if (!isWindows) return;
        for (const profile of [
            { id: 'powershell', name: 'Windows PowerShell', path: 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', args: ['-NoLogo', '-NoProfile'] },
            { id: 'cmd', name: 'Command Prompt', path: 'C:/Windows/System32/cmd.exe', args: ['/D'] }
        ]) {
            commands.registerCommand({ id: 'nexcode.terminal.' + profile.id, label: 'NEXCODE: New ' + profile.name + ' in Project' }, {
                execute: async () => {
                    await this.workspace.ready;
                    await this.trust.getWorkspaceTrust();
                    const epoch = this.session.epoch;
                    const roots = this.workspace.tryGetRoots();
                    const allowed = () => epoch === this.session.epoch && this.trust.currentWorkspaceTrust === true
                        && this.permissions.get('shell') !== 'deny';
                    if (!allowed() || roots.length !== 1 || roots[0].resource.scheme !== 'file' || roots[0].isSymbolicLink) {
                        void this.messages.warn('Open one trusted local folder and review shell permission first.');
                        return;
                    }
                    if (this.permissions.get('shell') === 'ask' && !await new ConfirmDialog({
                        title: 'Project terminal', ok: 'Start shell', cancel: 'Cancel',
                        msg: 'Start ' + profile.name + ' with your Windows account privileges in this project?'
                    }).open()) return;
                    if (!allowed()) return;
                    const term = await this.terminals.newTerminal({
                        title: profile.name, shellPath: profile.path.split('/').join('\\'), shellArgs: profile.args,
                        cwd: roots[0].resource.toString(), destroyTermOnClose: true, useServerTitle: false
                    });
                    const close = () => term.dispose();
                    const switched = this.session.onDidSwitch(close);
                    const changed = this.permissions.onDidChange(() => { if (!allowed()) close(); });
                    term.disposed.connect(() => { switched.dispose(); changed.dispose(); });
                    if (!allowed()) { close(); return; }
                    try {
                        await this.terminals.open(term);
                        if (!allowed() || term.isDisposed) { close(); return; }
                        await term.start();
                    } catch {
                        close();
                        void this.messages.error('Unable to launch ' + profile.name + '. Check the Windows installation path.');
                    }
                }
            });
        }
    }
}
