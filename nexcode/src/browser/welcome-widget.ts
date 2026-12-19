import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget, Message } from '@theia/core/lib/browser';
import { SingleTextInputDialog } from '@theia/core/lib/browser/dialogs';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { getProjectNameValidationError } from './project-name';

@injectable()
export class WelcomeWidget extends BaseWidget {
    static readonly ID = 'nexcode.welcome';

    constructor(
        @inject(CommandRegistry) private readonly commands: CommandRegistry,
        @inject(FileDialogService) private readonly fileDialogService: FileDialogService,
        @inject(FileService) private readonly fileService: FileService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService
    ) {
        super();
        this.id = WelcomeWidget.ID;
        this.title.label = 'Welcome';
        this.title.caption = 'Start working in NEXCODE';
        this.title.iconClass = 'codicon codicon-home';
        this.addClass('nexcode-welcome-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-welcome-content';

        const eyebrow = document.createElement('p');
        eyebrow.className = 'nexcode-welcome-eyebrow';
        eyebrow.textContent = 'NEXCODE IDE';

        const heading = document.createElement('h1');
        heading.textContent = 'Think. Design. Build. Verify. Deploy.';

        const introduction = document.createElement('p');
        introduction.className = 'nexcode-welcome-introduction';
        introduction.textContent = 'Your workspace is the starting point. Open a project folder to edit files, use the terminal, and trace requirements to test evidence.';

        const actions = document.createElement('div');
        actions.className = 'nexcode-welcome-actions';

        const createProject = this.createAction('Create Project', 'theia-button');
        this.addEventListener(createProject, 'click', () => {
            void this.createProject();
        });

        const openFolder = this.createAction('Open Folder', 'theia-button');
        this.addEventListener(openFolder, 'click', () => this.executeWorkspaceCommand('workspace:openFolder'));

        const openRecent = this.createAction('Open Recent', 'theia-button secondary');
        this.addEventListener(openRecent, 'click', () => this.executeWorkspaceCommand('workspace:openRecent'));

        actions.append(createProject, openFolder, openRecent);

        const status = document.createElement('p');
        status.className = 'nexcode-welcome-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        const principles = document.createElement('section');
        principles.className = 'nexcode-welcome-principles';
        principles.setAttribute('aria-label', 'NEXCODE principles');

        for (const [title, description] of [
            ['Local-first', 'Keep core editing available offline.'],
            ['Evidence-led', 'Verify features with executed checks, not AI claims.'],
            ['Human-controlled', 'Review changes and approve sensitive actions.']
        ]) {
            const item = document.createElement('article');
            const itemHeading = document.createElement('h2');
            itemHeading.textContent = title;
            const itemDescription = document.createElement('p');
            itemDescription.textContent = description;
            item.append(itemHeading, itemDescription);
            principles.append(item);
        }

        content.append(eyebrow, heading, introduction, actions, status, principles);
        this.node.append(content);
    }

    protected override onActivateRequest(message: Message): void {
        super.onActivateRequest(message);
        this.node.querySelector<HTMLButtonElement>('button')?.focus();
    }

    private createAction(label: string, className: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.className = className;
        button.type = 'button';
        button.textContent = label;
        return button;
    }

    private executeWorkspaceCommand(commandId: string): void {
        void this.commands.executeCommand(commandId).catch(error => {
            this.setStatus(`Could not ${commandId === 'workspace:openFolder' ? 'open a folder' : 'open recent workspaces'}: ${error instanceof Error ? error.message : String(error)}`);
        });
    }

    private async createProject(): Promise<void> {
        try {
            const parent = await this.fileDialogService.showOpenDialog({
                title: 'Choose where to create the project',
                openLabel: 'Select Location',
                canSelectFiles: false,
                canSelectFolders: true
            });
            if (!parent) {
                return;
            }

            const dialog = new SingleTextInputDialog({
                title: 'Create Project',
                confirmButtonLabel: 'Create Project',
                placeholder: 'Project name',
                validate: name => getProjectNameValidationError(name) ?? ''
            });
            const name = await dialog.open();
            if (!name) {
                return;
            }

            const project = parent.resolve(name);
            if (await this.fileService.exists(project)) {
                this.setStatus(`A file or folder named "${name}" already exists in that location.`);
                return;
            }

            await this.fileService.createFolder(project);
            await this.workspaceService.openWorkspace(project);
        } catch (error) {
            this.setStatus(`Could not create the project: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private setStatus(message: string): void {
        const status = this.node.querySelector<HTMLElement>('.nexcode-welcome-status');
        if (status) {
            status.textContent = message;
        }
    }
}
