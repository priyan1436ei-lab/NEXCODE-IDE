import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser/widgets/widget';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileStat } from '@theia/filesystem/lib/common/files';
import { EvidenceReport, evaluateRequirementStatus, parseEvidenceReport, RequirementStatus } from './evidence-model';
import { RequirementsManifest, parseRequirementsManifest } from './requirements-manifest';

interface RootRequirements {
    root: FileStat;
    manifest: RequirementsManifest;
    manifestSha256: string;
    fileSha256: Record<string, string>;
    evidence?: EvidenceReport;
}

async function readWorkspaceFile(fileService: FileService, root: FileStat, relativePath: string): Promise<string> {
    const segments = relativePath.split('/');
    if (relativePath.startsWith('/') || relativePath.includes('\\')
        || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
        throw new Error(`Not a safe workspace-relative path: ${relativePath}`);
    }

    let resource = root.resource;
    for (let index = 0; index < segments.length; index += 1) {
        resource = resource.resolve(segments[index]);
        const stat = await fileService.resolve(resource);
        if (stat.isSymbolicLink) {
            throw new Error(`Refusing to read a symbolic link while resolving ${relativePath}.`);
        }
        if (index < segments.length - 1 && !stat.isDirectory) {
            throw new Error(`Cannot resolve ${relativePath}: ${segments[index]} is not a directory.`);
        }
        if (index === segments.length - 1 && !stat.isFile) {
            throw new Error(`${relativePath} is not a file.`);
        }
    }

    return (await fileService.read(resource)).value;
}

async function sha256(content: string): Promise<string> {
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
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
                if (!await this.fileService.exists(root.resource.resolve('.nexcode/requirements.json'))) {
                    continue;
                }

                const manifestContent = await readWorkspaceFile(this.fileService, root, '.nexcode/requirements.json');
                const manifest = parseRequirementsManifest(manifestContent);
                const filePaths = new Set([
                    ...manifest.requirements.flatMap(requirement => requirement.sourceFiles),
                    ...manifest.requirements.flatMap(requirement => requirement.tests.map(selector => selector.slice(0, selector.lastIndexOf('#'))))
                ]);
                const fileSha256: Record<string, string> = {};
                for (const filePath of filePaths) {
                    if (!await this.fileService.exists(root.resource.resolve(filePath))) {
                        continue;
                    }
                    fileSha256[filePath] = await sha256(await readWorkspaceFile(this.fileService, root, filePath));
                }

                const evidencePath = '.nexcode/evidence.json';
                const evidence = await this.fileService.exists(root.resource.resolve(evidencePath))
                    ? parseEvidenceReport(await readWorkspaceFile(this.fileService, root, evidencePath))
                    : undefined;
                projects.push({
                    root,
                    manifest,
                    manifestSha256: await sha256(manifestContent),
                    fileSha256,
                    evidence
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
        const requirements = projects.flatMap(project => project.manifest.requirements.map(requirement => ({
            project,
            requirement,
            status: evaluateRequirementStatus(requirement, project.evidence, project.manifestSha256, project.fileSha256)
        })));
        const total = requirements.length;
        const verified = requirements.filter(item => item.status === 'verified').length;

        const summary = document.createElement('p');
        summary.className = 'nexcode-requirements-summary';
        summary.textContent = `${verified} verified / ${total} requirements`;

        const note = document.createElement('p');
        note.className = 'nexcode-requirements-note';
        note.textContent = 'Verification requires passing linked tests and unchanged manifest/source hashes. Local reports are not signed attestations.';
        this.content.append(summary, note);

        for (const project of projects) {
            const section = document.createElement('section');
            section.className = 'nexcode-requirements-project';

            const title = document.createElement('h3');
            title.textContent = project.manifest.project;
            title.title = project.root.resource.toString();
            section.append(title);

            for (const item of requirements.filter(entry => entry.project === project)) {
                const { requirement, status: requirementStatus } = item;
                const card = document.createElement('article');
                card.className = 'nexcode-requirement-card';

                const cardHeader = document.createElement('div');
                cardHeader.className = 'nexcode-requirement-card-header';

                const identifier = document.createElement('span');
                identifier.className = 'nexcode-requirement-id';
                identifier.textContent = requirement.id;

                const status = document.createElement('span');
                status.className = `nexcode-requirement-status nexcode-requirement-status-${requirementStatus}`;
                status.textContent = this.statusLabel(requirementStatus);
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
                const linkedFiles = `${requirement.sourceFiles.length} source file${requirement.sourceFiles.length === 1 ? '' : 's'}`;
                const linkedTests = `${requirement.tests.length} linked test${requirement.tests.length === 1 ? '' : 's'}`;
                testReferences.textContent = `${linkedFiles} / ${linkedTests}`;
                card.append(testReferences);
                section.append(card);
            }

            this.content.append(section);
        }
    }

    private statusLabel(status: RequirementStatus): string {
        switch (status) {
            case 'verified':
                return 'Verified';
            case 'failed':
                return 'Failed';
            case 'testing':
                return 'Testing';
            case 'unverified':
                return 'Unverified';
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
