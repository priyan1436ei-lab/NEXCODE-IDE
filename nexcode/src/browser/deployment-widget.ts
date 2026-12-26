import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { PermissionService } from './permission-service';
import { DeploymentAction, getDeploymentCommand } from './deployment-policy';

@injectable()
export class DeploymentWidget extends BaseWidget {
    static readonly ID = 'nexcode.deployment';

    constructor(
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(WorkspaceTrustService) private readonly trust: WorkspaceTrustService,
        @inject(TerminalService) private readonly terminalService: TerminalService,
        @inject(PermissionService) private readonly permissions: PermissionService
    ) {
        super();
        this.id = DeploymentWidget.ID;
        this.title.label = 'Deployment';
        this.title.caption = 'Local and Docker deployment workflows';
        this.title.iconClass = 'codicon codicon-rocket';
        this.addClass('nexcode-deployment-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-deployment-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Deployment Studio';
        const note = document.createElement('p');
        note.textContent = 'Local build and Docker build only. Cloud deployment providers require separate credential and approval integration.';

        const image = document.createElement('input');
        image.type = 'text';
        image.value = 'nexcode-app';
        image.setAttribute('aria-label', 'Docker image name');

        const actions = document.createElement('div');
        actions.className = 'nexcode-deployment-actions';
        const local = this.createAction('Run Local Build');
        const docker = this.createAction('Build Docker Image');
        actions.append(local, docker);

        const status = document.createElement('p');
        status.className = 'nexcode-deployment-status';
        status.setAttribute('role', 'status');
        content.append(heading, note, image, actions, status);
        this.node.append(content);

        this.addEventListener(local, 'click', () => void this.runAction('localhost', image.value, status));
        this.addEventListener(docker, 'click', () => void this.runAction('docker', image.value, status));
    }

    private createAction(label: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.className = 'theia-button';
        button.type = 'button';
        button.textContent = label;
        return button;
    }

    private canBuild(): boolean {
        return !this.isDisposed && this.permissions.get('deploy') !== 'deny' && this.permissions.get('shell') !== 'deny';
    }

    private async runAction(action: DeploymentAction, imageName: string, status: HTMLElement): Promise<void> {
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (!this.canBuild()) {
                status.textContent = 'Blocked: both deployment and shell permissions are required.';
                return;
            }
            if (!window.confirm(`Run ${action === 'localhost' ? 'the local npm build' : 'a Docker image build'} in the active workspace?`)) {
                status.textContent = 'Deployment action cancelled.';
                return;
            }
            const command = getDeploymentCommand(action, imageName);
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (this.isDisposed || roots.length !== 1) {
                status.textContent = 'Open one workspace folder before deploying.';
                return;
            }
            if (!this.canBuild()) throw new Error('Build permission was revoked.');
            const cwd = roots[0].resource.path.fsPath();
            const terminal = await this.terminalService.newTerminal({
                title: action === 'localhost' ? 'NEXCODE Local Build' : 'NEXCODE Docker Build',
                cwd
            });
            try {
                if (!this.canBuild()) throw new Error('Build permission was revoked.');
                await this.terminalService.open(terminal);
                if (!this.canBuild()) throw new Error('Build permission was revoked.');
                await terminal.start();
                if (!await this.trust.getWorkspaceTrust() || !this.canBuild()) {
                    throw new Error('Workspace trust or build permission was revoked.');
                }
            } catch (error) {
                terminal.dispose();
                throw error;
            }
            await terminal.executeCommand({ cwd, args: command });
            status.textContent = `${action === 'localhost' ? 'Local build' : 'Docker build'} started in the integrated terminal.`;
        } catch (error) {
            status.textContent = `Deployment action failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}
