import '../../src/browser/welcome-refresh.css';
import URI from '@theia/core/lib/common/uri';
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
        content.className = 'nexcode-welcome-content nx-home';

        const heading = document.createElement('h1');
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

        const tools = this.createAction('Developer Tools', 'theia-button secondary');
        tools.onclick = () => { void this.commands.executeCommand('nexcode.tools.choose').catch(() => this.setStatus('Could not open Developer Tools.')); };
        const template = this.createAction('From Template', 'theia-button secondary');
        template.onclick = () => { void this.commands.executeCommand('nexcode.tools.template').catch(() => this.setStatus('Could not open the template picker.')); };
        for (const [button, name] of [[createProject, 'new-folder'], [openFolder, 'folder-opened'],
            [openRecent, 'history'], [template, 'files'], [tools, 'tools']] as const) {
            const icon = document.createElement('span');
            icon.className = 'codicon codicon-' + name;
            icon.setAttribute('aria-hidden', 'true');
            button.title = button.textContent || '';
            button.prepend(icon);
        }
        actions.append(openFolder, createProject, template, openRecent, tools);

        const status = document.createElement('p');
        status.className = 'nexcode-welcome-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');

        const start = document.createElement('section');
        start.className = 'nx-start';
        heading.textContent = 'NEXCODE';
        const mark = document.createElement('span');
        mark.className = 'nx-crystal';
        mark.setAttribute('aria-hidden', 'true');
        heading.prepend(mark);
        start.append(heading, actions, status);
        const recent = document.createElement('section');
        recent.className = 'nx-recent';
        const title = document.createElement('h2');
        title.textContent = 'Recent projects';
        const filter = document.createElement('input');
        filter.type = 'search';
        filter.placeholder = 'Filter projects';
        filter.setAttribute('aria-label', 'Filter recent projects');
        const search = document.createElement('label');
        search.className = 'nx-home-search';
        const magnifier = document.createElement('span');
        magnifier.className = 'codicon codicon-search';
        magnifier.setAttribute('aria-hidden', 'true');
        search.append(magnifier, filter);
        const count = document.createElement('span');
        count.className = 'nx-recent-count';
        count.setAttribute('role', 'status');
        title.append(count);
        const list = document.createElement('div');
        list.className = 'nx-recent-list';
        // Generate a single static contour motif per welcome view. No animation or canvas timers.
        const ns = 'http://www.w3.org/2000/svg';
        const landscape = document.createElementNS(ns, 'svg');
        landscape.setAttribute('viewBox', '0 -24 320 170');
        landscape.setAttribute('aria-hidden', 'true');
        landscape.classList.add('nx-contours');
        for (let i = 0; i < 36; i++) {
            const curve = document.createElementNS(ns, 'path');
            const t = i / 35;
            curve.setAttribute('d', `M-6 ${93-55*t} C76 ${-68+175*t} 116 ${174-168*t} 185 ${64+10*t} S258 ${-34+180*t} 328 ${65-18*t}`);
            curve.setAttribute('opacity', String(.42 + .54 * Math.abs(2*t-1)));
            curve.style.stroke = `color-mix(in srgb, var(--nx-wave-start) ${100-i*100/35}%, var(--nx-wave-end))`;
            landscape.append(curve);
        }
        const artwork = document.createElement('div');
        artwork.className = 'nx-home-art';
        artwork.setAttribute('aria-hidden', 'true');
        artwork.append(landscape);
        const dock = document.createElement('nav');
        dock.className = 'nx-launch';
        dock.setAttribute('aria-label', 'Workbench shortcuts');
        for (const [icon, label, hint, command] of [
            ['pulse', 'Activity', 'Tasks, Git and memory', 'nexcode.pulse'],
            ['beaker', 'Testing', 'Requirements and runs', 'nexcode.open.requirements'],
            ['color-mode', 'Appearance', 'Themes and glass', 'nexcode.open.settings']
        ]) {
            const button = this.createAction(label, 'nx-launch-item');
            button.title = label + ' · ' + hint;
            const glyph = document.createElement('span');
            glyph.className = 'codicon codicon-' + icon;
            glyph.setAttribute('aria-hidden', 'true');
            const detail = document.createElement('small');
            detail.textContent = hint;
            button.prepend(glyph);
            button.append(detail);
            button.onclick = () => {
                status.textContent = '';
                void this.commands.executeCommand(command).catch(() => this.setStatus('Could not open ' + label + '.'));
            };
            dock.append(button);
        }
        list.textContent = 'Loading recent projects…';
        recent.append(title, search, list);
        content.append(start, recent, dock);
        void this.workspaceService.recentWorkspaces().then(paths => {
            if (this.isDisposed) return;
            const projects = Array.from(new Set(paths)).filter(path => path.startsWith('file:')).map(path => new URI(path));
            const index = projects.map(uri => ({ uri, key: uri.path.fsPath().toLowerCase() }));
            let limit = 12;
            const render = (): void => {
                list.replaceChildren();
                const query = filter.value.trim().toLowerCase();
                const results = query ? index.filter(item => item.key.includes(query)) : index;
                count.textContent = results.length ? String(results.length) : '';
                for (const { uri } of results.slice(0, limit)) {
                    const button = this.createAction(uri.path.base || uri.path.fsPath(), 'nx-project');
                    const location = document.createElement('small');
                    location.textContent = uri.path.dir.fsPath();
                    button.title = uri.path.fsPath();
                    const folder = document.createElement('span');
                    folder.className = 'codicon codicon-folder';
                    folder.setAttribute('aria-hidden', 'true');
                    button.prepend(folder);
                    button.append(location);
                    button.onclick = () => {
                        void this.workspaceService.openWorkspace(uri).catch(() => this.setStatus('Cannot open this project. Check its location.'));
                    };
                    list.append(button);
                }
                if (results.length > limit) {
                    const more = this.createAction('Show more projects', 'nx-more-projects theia-button secondary');
                    more.onclick = () => {
                        const next = limit;
                        limit += 12;
                        render();
                        list.querySelectorAll<HTMLButtonElement>('.nx-project')[next]?.focus();
                    };
                    list.append(more);
                }
                if (!list.childElementCount) {
                    if (!query) list.append(artwork);
                    const empty = document.createElement('p');
                    empty.className = 'nx-empty-recent';
                    empty.textContent = query ? 'No matching projects.' : 'Projects you open will appear here.';
                    list.append(empty);
                }
            };
            filter.oninput = () => { limit = 12; render(); list.scrollTop = 0; };
            // Theia handles shortcuts on document capture. Handle only our own focused controls first.
            const navigate = (e: KeyboardEvent) => {
                if (e.target !== filter && !(e.target instanceof HTMLButtonElement && list.contains(e.target))) return;
                if (e.defaultPrevented || e.shiftKey) return;
                if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
                if (e.target === filter) {
                    if (!['Escape', 'ArrowDown', 'Enter'].includes(e.key) || (e.key === 'Escape' && !filter.value)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                        filter.value = '';
                        limit = 12;
                        render();
                    } else {
                        const first = list.querySelector<HTMLButtonElement>('.nx-project');
                        if (e.key === 'Enter') first?.click();
                        else first?.focus();
                    }
                    return;
                }
                if (!(e.target instanceof HTMLButtonElement)) return;
                if (!['ArrowDown','ArrowUp','Escape'].includes(e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') { filter.focus(); return; }
                const next = e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling;
                if (next instanceof HTMLButtonElement) next.focus();
                else if (e.key === 'ArrowUp') filter.focus();
            };
            window.addEventListener('keydown', navigate, true);
            this.toDispose.push({ dispose: () => window.removeEventListener('keydown', navigate, true) });
            render();
        }).catch(() => { list.textContent = 'Recent projects are unavailable.'; });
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
