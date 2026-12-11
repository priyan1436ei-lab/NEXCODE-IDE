import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser/widgets/widget';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileStat } from '@theia/filesystem/lib/common/files';
import { RequirementsManifest, parseRequirementsManifest } from './requirements-manifest';

interface RootRequirements {
    root: FileStat;
    manifest: RequirementsManifest;
}

@injectable()
export class RequirementsWidget extends BaseWidget {
    static readonly ID = 'nexcode.requirements';
    private readonly content = document.createElement('div');
    private refreshRequest = 0;

    constructor(
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(FileService) private readonly fileService: FileService
    ) {
        super();
        this.id = RequirementsWidget.ID;
        this.title.label = 'Requirements';
        this.title.caption = 'Requirement traceability and verification evidence';
        this.title.iconClass = 'codicon codicon-checklist';
        this.addClass('nexcode-requirements-widget');

        const header = document.createElement('header');
        header.className = 'nexcode-requirements-header';

        const heading = document.createElement('h2');
        heading.className = 'nexcode-requirements-heading';
        heading.textContent = 'Project requirements';

        const refreshButton = document.createElement('button');
        refreshButton.className = 'theia-button nexcode-requirements-refresh';
        refreshButton.type = 'button';
        refreshButton.textContent = 'Refresh';
        this.addEventListener(refreshButton, 'click', () => {
            void this.refresh();
        });

        header.append(heading, refreshButton);
        this.content.className = 'nexcode-requirements-content';
        this.node.append(header, this.content);

        this.toDispose.push(this.workspaceService.onWorkspaceChanged(() => {
            void this.refresh();
        }));
        void this.refresh();
    }

    async refresh(): Promise<void> {
        const request = ++this.refreshRequest;
        this.showMessage('Loading requirements...');

        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (roots.length === 0) {
                this.showMessage('Open a project folder to load its requirements.');
                return;
            }

            const projects: RootRequirements[] = [];
            for (const root of roots) {
                const manifestUri = root.resource.resolve('.nexcode/requirements.json');
                if (!await this.fileService.exists(manifestUri)) {
                    continue;
                }

                const file = await this.fileService.read(manifestUri);
                projects.push({
                    root,
                    manifest: parseRequirementsManifest(file.value)
                });
            }

            if (request !== this.refreshRequest) {
                return;
            }
            if (projects.length === 0) {
                this.showMessage('No requirements manifest found. Add .nexcode/requirements.json to a workspace root.');
                return;
            }
            this.renderProjects(projects);
        } catch (error) {
            if (request === this.refreshRequest) {
                this.showMessage(`Could not load requirements: ${error instanceof Error ? error.message : String(error)}`, true);
            }
        }
    }

    private renderProjects(projects: RootRequirements[]): void {
        this.content.replaceChildren();
        const total = projects.reduce((count, item) => count + item.manifest.requirements.length, 0);

        const summary = document.createElement('p');
        summary.className = 'nexcode-requirements-summary';
        summary.textContent = `0 verified / ${total} requirements`;
        this.content.append(summary);

        const note = document.createElement('p');
        note.className = 'nexcode-requirements-note';
        note.textContent = 'Requirements stay unverified until test execution produces linked evidence.';
        this.content.append(note);

        for (const project of projects) {
            const section = document.createElement('section');
            section.className = 'nexcode-requirements-project';

            const title = document.createElement('h3');
            title.textContent = project.manifest.project;
            title.title = project.root.resource.toString();
            section.append(title);

            for (const requirement of project.manifest.requirements) {
                const card = document.createElement('article');
                card.className = 'nexcode-requirement-card';

                const cardHeader = document.createElement('div');
                cardHeader.className = 'nexcode-requirement-card-header';

                const identifier = document.createElement('span');
                identifier.className = 'nexcode-requirement-id';
                identifier.textContent = requirement.id;

                const status = document.createElement('span');
                status.className = 'nexcode-requirement-status';
                status.textContent = 'Unverified';
                cardHeader.append(identifier, status);
                card.append(cardHeader);

                const statement = document.createElement('p');
                statement.className = 'nexcode-requirement-statement';
                statement.textContent = requirement.statement;
                card.append(statement);

                const criteria = document.createElement('ul');
                criteria.className = 'nexcode-requirement-criteria';
                for (const criterion of requirement.acceptanceCriteria) {
                    const item = document.createElement('li');
                    item.textContent = criterion;
                    criteria.append(item);
                }
                card.append(criteria);

                const testReferences = document.createElement('p');
                testReferences.className = 'nexcode-requirement-tests';
                testReferences.textContent = requirement.tests.length === 0
                    ? 'No linked tests'
                    : `${requirement.tests.length} linked test${requirement.tests.length === 1 ? '' : 's'}`;
                card.append(testReferences);
                section.append(card);
            }

            this.content.append(section);
        }
    }

    private showMessage(message: string, isError = false): void {
        this.content.replaceChildren();
        const status = document.createElement('p');
        status.className = isError
            ? 'nexcode-requirements-message nexcode-requirements-error'
            : 'nexcode-requirements-message';
        status.textContent = message;
        this.content.append(status);
    }
}
