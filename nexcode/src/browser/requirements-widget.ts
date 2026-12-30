import { StudioWidget } from './studio-widget';
import { WorkspaceSession } from './workspace-session';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { open, OpenerService } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common/message-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileStat } from '@theia/filesystem/lib/common/files';
import { EvidenceReport, evidenceContextReason, evaluateCurrentRequirement, parseEvidenceReport, RequirementStatus } from './evidence-model';
import { Requirement, RequirementsManifest, parseRequirementsManifest } from './requirements-manifest';
import { PermissionService } from './permission-service';
import { TestExecutionService, EvidenceHistory, EvidenceContext } from '../common/test-execution-service';

interface RootRequirements {
    root: FileStat;
    manifest: RequirementsManifest;
    manifestSha256: string;
    fileSha256: Record<string, string>;
    evidence?: EvidenceReport;
    context?: EvidenceContext;
    history?: EvidenceHistory;
    historyError?: string;
}

async function readWorkspaceFile(fileService: FileService, root: FileStat, relativePath: string, ensureCurrent: () => void): Promise<string> {
    const segments = relativePath.split('/');
    if (relativePath.startsWith('/') || relativePath.includes('\\')
        || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
        throw new Error(`Not a safe workspace-relative path: ${relativePath}`);
    }

    let resource = root.resource;
    for (let index = 0; index < segments.length; index += 1) {
        resource = resource.resolve(segments[index]);
        ensureCurrent();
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

    ensureCurrent();
    return (await fileService.read(resource)).value;
}

async function sha256(content: string): Promise<string> {
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

@injectable()
export class RequirementsWidget extends StudioWidget {
    static readonly ID = 'nexcode.requirements';
    private readonly content = document.createElement('div');
    private refreshRequest = 0;
    private readonly filters = new Map<string, { query: string; outcome: string }>();
    private readonly testRunStatuses = new Map<string, string>();
    private readonly runningTestRoots = new Map<string, string>();

    constructor(
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(TestExecutionService) private readonly testExecution: TestExecutionService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(WorkspaceTrustService) private readonly trust: WorkspaceTrustService,
        @inject(FileService) private readonly fileService: FileService,
        @inject(OpenerService) private readonly openerService: OpenerService,
        @inject(MessageService) private readonly messageService: MessageService,
        @inject(PermissionService) private readonly permissions: PermissionService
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

        this.toDispose.push(this.session.onDidSwitch(() => {
            this.content.replaceChildren();
            this.testRunStatuses.clear();
            this.filters.clear();
            for (const id of this.runningTestRoots.values()) void this.testExecution.cancelRun(id).catch(() => undefined);
            this.runningTestRoots.clear();
            void this.refresh();
        }));
        this.toDispose.push(this.permissions.onDidChange(() => {
            if (this.permissions.get('workspace-read') === 'deny') {
                this.testRunStatuses.clear();
                this.filters.clear();
            }
            if (this.permissions.get('workspace-read') === 'deny' || this.permissions.get('workspace-edit') === 'deny'
                || this.permissions.get('shell') === 'deny') {
                for (const id of this.runningTestRoots.values()) {
                    void this.testExecution.cancelRun(id).catch(() => undefined);
                }
            }
            void this.refresh();
        }));
        this.toDispose.push(this.session.onDidChangeFiles(() => void this.refresh()));
        this.toDispose.push({ dispose: () => { this.refreshRequest++; } });
        // Git metadata may be ignored by file watchers. While the studio is
        // visible, re-evaluate revision/configuration without disturbing forms.
        const revisionTimer = setInterval(() => {
            if (this.isVisible && !this.hasOpenRequirementForm() && !this.runningTestRoots.size) {
                void this.refresh();
            }
        }, 10_000);
        this.toDispose.push({ dispose: () => clearInterval(revisionTimer) });
        void this.refresh();
    }

    async refresh(): Promise<void> {
        const request = ++this.refreshRequest;
        if (this.permissions.get('workspace-read') === 'deny') {
            this.showMessage('Workspace reads are denied by the Permission Dashboard.', true);
            return;
        }
        if (this.hasOpenRequirementForm()) return;
        const ensureCurrent = (): void => {
            if (this.isDisposed || request !== this.refreshRequest) throw new Error('Requirements refresh superseded.');
        };
        if (!this.content.hasChildNodes()) {
            this.showMessage('Loading requirements...');
        }

        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (roots.length === 0) {
                if (!this.hasOpenRequirementForm()) {
                    this.showMessage('Open a project folder to load its requirements.');
                }
                return;
            }

            const projects: RootRequirements[] = [];
            for (const root of roots) {
                ensureCurrent();
                if (!await this.fileService.exists(root.resource.resolve('.nexcode/requirements.json'))) {
                    continue;
                }

                const manifestContent = await readWorkspaceFile(this.fileService, root, '.nexcode/requirements.json', ensureCurrent);
                const manifest = parseRequirementsManifest(manifestContent);
                const filePaths = new Set([
                    ...manifest.requirements.flatMap(requirement => requirement.sourceFiles),
                    ...manifest.requirements.flatMap(requirement => requirement.tests.map(selector => selector.slice(0, selector.lastIndexOf('#'))))
                ]);
                const fileSha256: Record<string, string> = {};
                for (const filePath of filePaths) {
                    ensureCurrent();
                    if (!await this.fileService.exists(root.resource.resolve(filePath))) {
                        continue;
                    }
                    fileSha256[filePath] = await sha256(await readWorkspaceFile(this.fileService, root, filePath, ensureCurrent));
                }

                const evidencePath = '.nexcode/evidence.json';
                ensureCurrent();
                const evidence = await this.fileService.exists(root.resource.resolve(evidencePath))
                    ? parseEvidenceReport(await readWorkspaceFile(this.fileService, root, evidencePath, ensureCurrent))
                    : undefined;
                ensureCurrent();
                let context: EvidenceContext | undefined;
                try {
                    context = await this.testExecution.getEvidenceContext(root.resource.path.fsPath());
                } catch { /* fail closed: no current verification */ }
                ensureCurrent();
                let history: EvidenceHistory | undefined;
                let historyError: string | undefined;
                try {
                    history = await this.testExecution.listEvidenceHistory(root.resource.path.fsPath());
                } catch (error) {
                    historyError = error instanceof Error ? error.message : String(error);
                }
                projects.push({
                    root,
                    manifest,
                    manifestSha256: await sha256(manifestContent),
                    fileSha256,
                    evidence, context, history, historyError
                });
            }

            if (request !== this.refreshRequest) {
                return;
            }
            if (this.hasOpenRequirementForm()) {
                return;
            }
            if (projects.length === 0) {
                this.showMessage('No requirements manifest found. Add .nexcode/requirements.json to a workspace root.');
                return;
            }
            this.renderProjects(projects);
        } catch (error) {
            if (request === this.refreshRequest) {
                const message = `Could not load requirements: ${error instanceof Error ? error.message : String(error)}`;
                const formStatus = this.content.querySelector<HTMLElement>('.nexcode-requirement-form-status');
                if (formStatus) {
                    formStatus.textContent = message;
                } else {
                    this.showMessage(message, true);
                }
            }
        }
    }

    private hasOpenRequirementForm(): boolean {
        return this.content.querySelector('.nexcode-requirement-form') !== null;
    }

    private async runDeclaredTests(project: RootRequirements, button: HTMLButtonElement): Promise<void> {
        const epoch = this.session.epoch;
        const projectKey = project.root.resource.path.fsPath();
        const updateStatus = (message: string): void => {
            if (this.isDisposed || this.session.epoch !== epoch || this.permissions.get('workspace-read') === 'deny') return;
            this.testRunStatuses.set(projectKey, message);
            this.content.querySelectorAll<HTMLElement>('.nexcode-requirements-test-run-status').forEach(currentStatus => {
                if (currentStatus.dataset.projectRoot === projectKey) {
                    currentStatus.textContent = message;
                }
            });
        };
        if (!await this.trust.getWorkspaceTrust()) {
            updateStatus('Blocked: test execution requires a trusted workspace.');
            return;
        }
        if (this.isDisposed || this.session.epoch !== epoch || this.permissions.get('workspace-read') === 'deny') return;
        if (this.runningTestRoots.has(projectKey)) return;
        const selectors = new Set(project.manifest.requirements.flatMap(requirement => requirement.tests));
        if (selectors.size === 0) {
            updateStatus('No declared Node test selectors are available.');
            return;
        }
        const shellPermission = this.permissions.get('shell');
        const editPermission = this.permissions.get('workspace-edit');
        if (shellPermission === 'deny' || editPermission === 'deny') {
            updateStatus('Blocked: shell and workspace-edit permissions are required to run tests and save evidence.');
            return;
        }
        if ((shellPermission === 'ask' || editPermission === 'ask')
            && !window.confirm(`Run ${selectors.size} declared Node test selector${selectors.size === 1 ? '' : 's'}? Workspace test code will execute with your user permissions. NEXCODE will save the results to .nexcode/evidence.json.`)) {
            updateStatus('Test run cancelled.');
            return;
        }

        const runId = window.crypto.randomUUID();
        this.runningTestRoots.set(projectKey, runId);
        button.disabled = true;
        updateStatus('Running declared tests...');
        void this.refresh();
        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (epoch !== this.session.epoch || this.isDisposed || !roots.some(root => root.resource.path.fsPath() === projectKey)) {
                throw new Error('The selected workspace has been closed.');
            }
            if (this.permissions.get('workspace-read') === 'deny' || this.permissions.get('workspace-edit') === 'deny'
                || this.permissions.get('shell') === 'deny') throw new Error('Test permission was revoked.');
            const check = (): void => {
                if (epoch !== this.session.epoch || this.isDisposed || this.runningTestRoots.get(projectKey) !== runId
                    || this.permissions.get('workspace-read') === 'deny'
                    || this.permissions.get('shell') !== shellPermission || this.permissions.get('workspace-edit') !== editPermission) {
                    throw new Error('Workspace or permissions changed. Review the test run again.');
                }
            };
            const manifest = await readWorkspaceFile(this.fileService, project.root, '.nexcode/requirements.json', check);
            if (await sha256(manifest) !== project.manifestSha256) throw new Error('Test manifest changed. Refresh and review it.');
            check();
            updateStatus('Executing declared tests...');
            const result = await this.session.track('Running tests', () => this.testExecution.runDeclaredTests(projectKey, runId), value => value);
            updateStatus(`Test run finished: ${result.passed} passed, ${result.failed} failed. Evidence saved to .nexcode/evidence.json.`);
            void this.refresh();
        } catch (error) {
            const message = `Test run failed: ${error instanceof Error ? error.message : String(error)}`;
            updateStatus(message);
        } finally {
            if (this.isDisposed || this.runningTestRoots.get(projectKey) !== runId) return;
            this.runningTestRoots.delete(projectKey);
            void this.refresh();
            button.disabled = false;
            this.content.querySelectorAll<HTMLButtonElement>('.nexcode-requirements-run-tests').forEach(currentButton => {
                if (currentButton.dataset.projectRoot === projectKey) {
                    currentButton.disabled = false;
                }
            });
        }
    }

    private renderProjects(projects: RootRequirements[]): void {
        const focused = document.activeElement;
        const restore = focused instanceof HTMLInputElement && this.content.contains(focused) && focused.type === 'search'
            ? { root: focused.dataset.projectRoot, start: focused.selectionStart, end: focused.selectionEnd } : undefined;
        this.content.replaceChildren();
        const requirements = projects.flatMap(project => project.manifest.requirements.map(requirement => ({
            project,
            requirement,
            ...(this.runningTestRoots.has(project.root.resource.path.fsPath())
                ? { status: 'testing' as RequirementStatus, reason: 'Declared tests are running.' }
                : evaluateCurrentRequirement(requirement, project.evidence, project.manifestSha256, project.fileSha256, project.context))
        })));
        const total = requirements.length;
        const verified = requirements.filter(item => item.status === 'verified').length;

        const summary = document.createElement('p');
        summary.className = 'nexcode-requirements-summary';
        summary.textContent = `${verified} verified / ${total} requirements`;

        const note = document.createElement('p');
        note.className = 'nexcode-requirements-note';
        note.textContent = 'Verification requires matching Git revision, configuration, manifest and linked source/test hashes. Local reports are not signed attestations.';
        this.content.append(summary, note);

        for (const project of projects) {
            const section = document.createElement('section');
            section.className = 'nexcode-requirements-project';

            const title = document.createElement('h3');
            title.textContent = project.manifest.project;
            title.title = project.root.resource.toString();
            const projectHeader = document.createElement('header');
            projectHeader.className = 'nexcode-requirements-project-header';
            const addRequirement = document.createElement('button');
            addRequirement.className = 'theia-button nexcode-requirements-add';
            addRequirement.type = 'button';
            addRequirement.textContent = 'Add Requirement';
            addRequirement.setAttribute('aria-label', `Add requirement to ${project.manifest.project}`);
            const projectKey = project.root.resource.path.fsPath();
            const testRunStatus = document.createElement('p');
            testRunStatus.className = 'nexcode-requirements-test-run-status';
            testRunStatus.setAttribute('role', 'status');
            testRunStatus.dataset.projectRoot = projectKey;
            testRunStatus.textContent = this.testRunStatuses.get(projectKey) ?? '';
            const runTests = document.createElement('button');
            runTests.className = 'theia-button nexcode-requirements-run-tests';
            runTests.type = 'button';
            runTests.textContent = 'Run Declared Tests';
            runTests.dataset.projectRoot = projectKey;
            runTests.disabled = this.runningTestRoots.has(projectKey)
                || !project.manifest.requirements.some(requirement => requirement.tests.length > 0);
            runTests.setAttribute('aria-label', `Run declared tests for ${project.manifest.project}`);
            this.addEventListener(addRequirement, 'click', () => {
                this.showRequirementForm(project, section);
            });
            this.addEventListener(runTests, 'click', () => {
                void this.runDeclaredTests(project, runTests);
            });
            const cancel = document.createElement('button');
            cancel.className = 'theia-button';
            cancel.textContent = 'Cancel Tests';
            cancel.type = 'button';
            cancel.disabled = !this.runningTestRoots.has(projectKey);
            this.addEventListener(cancel, 'click', async () => {
                const runId = this.runningTestRoots.get(projectKey);
                if (!runId) {
                    return;
                }
                try {
                    await this.testExecution.cancelRun(runId);
                    cancel.disabled = true;
                    testRunStatus.textContent = 'Cancellation requested...';
                } catch (error) {
                    testRunStatus.textContent = 'Cancellation failed: ' + String(error);
                }
            });
            projectHeader.append(title, runTests, cancel, addRequirement, testRunStatus);
            section.append(projectHeader);
            const staleReason = evidenceContextReason(project.evidence, project.context);
            const qualification = document.createElement('p');
            qualification.className = 'nexcode-requirements-qualification';
            qualification.textContent = staleReason ?? (project.context?.revisionState === 'local'
                ? 'Local evidence (non-Git folder).' : 'Evidence revision: ' + project.context?.revision?.slice(0, 12));
            section.append(qualification);

            if (project.evidence) {
                const evidence = document.createElement('div');
                evidence.className = 'nexcode-requirements-evidence';

                const runSummary = document.createElement('p');
                runSummary.className = 'nexcode-requirements-run-summary';
                runSummary.textContent = `${project.evidence.runner} • exit ${project.evidence.exitCode} • ${project.evidence.finishedAt}`;
                evidence.append(runSummary);

                section.append(evidence);
            }
            section.append(this.testExplorer(project));

            const history = document.createElement('details');
            history.className = 'nexcode-requirements-evidence';
            const historyHeading = document.createElement('summary');
            historyHeading.textContent = 'Archived evidence (historical only)';
            history.append(historyHeading);
            if (project.historyError) {
                const error = document.createElement('p');
                error.textContent = project.historyError;
                history.append(error);
            } else {
                const reportList = document.createElement('ul');
                for (const report of project.history?.reports ?? []) {
                    const entry = document.createElement('li');
                    entry.textContent = report.finishedAt + ' — exit ' + report.exitCode + ' — '
                        + report.passed + ' passed, ' + report.failed + ' failed'
                        + (report.revision ? ' — revision ' + report.revision.slice(0, 12) : '');
                    reportList.append(entry);
                }
                history.append(reportList);
                const notice = document.createElement('p');
                notice.textContent = 'Archived reports never verify current requirements. '
                    + (project.history?.truncated ? 'Showing the latest 20 archived reports. ' : '')
                    + (project.history?.unreadable ? project.history.unreadable + ' invalid or unreadable reports omitted.' : '');
                history.append(notice);
            }
            section.append(history);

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
                status.title = item.reason;
                const actions = document.createElement('div');
                actions.className = 'nexcode-requirement-actions';
                const edit = document.createElement('button');
                edit.className = 'theia-button';
                edit.type = 'button';
                edit.textContent = 'Edit';
                edit.setAttribute('aria-label', `Edit requirement ${requirement.id}`);
                const remove = document.createElement('button');
                remove.className = 'theia-button';
                remove.type = 'button';
                remove.textContent = 'Delete';
                remove.setAttribute('aria-label', `Delete requirement ${requirement.id}`);
                this.addEventListener(edit, 'click', () => {
                    this.showRequirementForm(project, section, requirement);
                });
                this.addEventListener(remove, 'click', () => {
                    void this.deleteRequirement(project, requirement.id, card);
                });
                actions.append(edit, remove);
                cardHeader.append(identifier, status, actions);
                card.append(cardHeader);
                const statusReason = document.createElement('p');
                statusReason.className = 'nexcode-requirements-note';
                statusReason.textContent = item.reason;
                card.append(statusReason);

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

                const references = document.createElement('div');
                references.className = 'nexcode-requirement-references';
                for (const filePath of requirement.sourceFiles) {
                    this.appendFileReference(references, project, filePath, `Source: ${filePath}`, `Open source file ${filePath}`);
                }
                for (const selector of requirement.tests) {
                    const filePath = selector.slice(0, selector.lastIndexOf('#'));
                    this.appendFileReference(references, project, filePath, `Test: ${selector}`, `Open test file ${filePath}`);
                }
                card.append(references);
                section.append(card);
            }

            this.content.append(section);
        }
        if (restore) this.content.querySelectorAll<HTMLInputElement>('.nx-test-tools input').forEach(input => {
            if (input.dataset.projectRoot === restore.root) {
                input.focus({ preventScroll: true });
                input.setSelectionRange(restore.start, restore.end);
            }
        });
    }

    private testExplorer(project: RootRequirements): HTMLElement {
        const key = project.root.resource.toString();
        const filter = this.filters.get(key) ?? { query: '', outcome: 'all' };
        this.filters.set(key, filter);
        const panel = document.createElement('section');
        panel.className = 'nexcode-requirements-evidence nx-tests';
        const title = document.createElement('h4');
        title.textContent = 'Test Explorer';
        const tools = document.createElement('div');
        tools.className = 'nx-test-tools';
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'theia-input';
        search.dataset.projectRoot = key;
        search.placeholder = 'Filter tests or IDs';
        search.setAttribute('aria-label', 'Filter declared tests');
        search.value = filter.query;
        const select = document.createElement('select');
        select.className = 'theia-select';
        select.setAttribute('aria-label', 'Test outcome');
        for (const name of ['All', 'Failed', 'Passed', 'Stale', 'Unreported']) select.add(new Option(name, name.toLowerCase()));
        select.value = filter.outcome;
        const count = document.createElement('p');
        count.setAttribute('role', 'status');
        const list = document.createElement('ul');
        list.className = 'nexcode-requirements-outcomes';
        tools.append(search, select);
        panel.append(title, tools, count, list);
        const results = new Map(project.evidence?.tests.map(item => [item.selector, item] as const));
        const links = new Map<string, { ids: string[]; stale: boolean }>();
        const report = project.evidence;
        const changed = evidenceContextReason(report, project.context) !== undefined || report?.manifestSha256 !== project.manifestSha256;
        for (const req of project.manifest.requirements) {
            const stale = changed || req.sourceFiles.some(file => !project.fileSha256[file] || project.fileSha256[file] !== report?.fileSha256[file]);
            for (const selector of req.tests) {
                const link = links.get(selector) ?? { ids: [], stale: false };
                link.ids.push(req.id);
                link.stale = link.stale || stale;
                links.set(selector, link);
            }
        }
        const rows = Array.from(links, ([selector, link]) => {
            const file = selector.slice(0, selector.lastIndexOf('#'));
            const result = results.get(selector);
            const stale = link.stale || !project.fileSha256[file] || project.fileSha256[file] !== report?.fileSha256[file];
            const status = !result ? 'unreported' : stale ? 'stale' : result.outcome;
            const row = document.createElement('li');
            row.className = 'nexcode-requirements-outcome nexcode-requirements-outcome-' + status;
            const label = status[0].toUpperCase() + status.slice(1) + ' • ' + selector
                + (result ? ' • ' + result.durationMs + ' ms' : '') + ' • ' + link.ids.join(', ');
            this.appendFileReference(row, project, file, label, 'Open declared test ' + selector);
            list.append(row);
            return { row, status, text: label.toLowerCase() };
        });
        const apply = (): void => {
            filter.query = search.value;
            filter.outcome = select.value;
            const query = filter.query.toLowerCase().trim();
            let visible = 0;
            for (const item of rows) {
                item.row.hidden = !item.text.includes(query) || (filter.outcome !== 'all' && item.status !== filter.outcome);
                if (!item.row.hidden) visible++;
            }
            count.textContent = rows.length ? visible + ' of ' + rows.length + ' declared tests shown. Run executes all declared tests.' : 'No tests declared.';
        };
        search.oninput = select.onchange = apply;
        apply();
        return panel;
    }

    private showRequirementForm(project: RootRequirements, section: HTMLElement, existing?: Requirement): void {
        section.querySelector('.nexcode-requirement-form')?.remove();
        const form = document.createElement('form');
        form.className = 'nexcode-requirement-form';
        form.setAttribute('aria-label', existing ? 'Edit project requirement' : 'New project requirement');

        const id = document.createElement('input');
        id.type = 'text';
        id.required = true;
        id.value = existing?.id ?? '';
        id.setAttribute('aria-label', 'Requirement ID');
        form.append(this.createRequirementField('Requirement ID', id));

        const statement = document.createElement('textarea');
        statement.rows = 2;
        statement.required = true;
        statement.value = existing?.statement ?? '';
        statement.setAttribute('aria-label', 'Requirement statement');
        form.append(this.createRequirementField('Statement', statement));

        const criteria = document.createElement('textarea');
        criteria.rows = 3;
        criteria.required = true;
        criteria.value = existing?.acceptanceCriteria.join('\n') ?? '';
        criteria.placeholder = 'One acceptance criterion per line';
        criteria.setAttribute('aria-label', 'Acceptance criteria');
        form.append(this.createRequirementField('Acceptance criteria', criteria));

        const sourceFiles = document.createElement('textarea');
        sourceFiles.rows = 2;
        sourceFiles.value = existing?.sourceFiles.join('\n') ?? '';
        sourceFiles.placeholder = 'Optional; one workspace-relative path per line';
        sourceFiles.setAttribute('aria-label', 'Source files');
        form.append(this.createRequirementField('Source files', sourceFiles));

        const tests = document.createElement('textarea');
        tests.rows = 2;
        tests.value = existing?.tests.join('\n') ?? '';
        tests.placeholder = 'Optional; one path/to/test#test-name selector per line';
        tests.setAttribute('aria-label', 'Linked tests');
        form.append(this.createRequirementField('Linked tests', tests));

        const status = document.createElement('p');
        status.className = 'nexcode-requirement-form-status';
        status.setAttribute('role', 'status');

        const actions = document.createElement('div');
        actions.className = 'nexcode-requirement-form-actions';
        const save = document.createElement('button');
        save.className = 'theia-button';
        save.type = 'submit';
        save.textContent = existing ? 'Update Requirement' : 'Save Requirement';
        const cancel = document.createElement('button');
        cancel.className = 'theia-button';
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        actions.append(save, cancel);
        form.append(status, actions);
        section.insertBefore(form, section.children[1] ?? null);

        // Keep draft inputs intact, but never display frozen verification as current.
        const summary = this.content.querySelector<HTMLElement>('.nexcode-requirements-summary');
        if (summary) summary.textContent = 'Verification paused. Save or cancel all drafts to refresh evidence.';
        this.content.querySelectorAll<HTMLElement>(
            '.nexcode-requirement-status, .nexcode-requirement-card .nexcode-requirements-note, '
            + '.nexcode-requirements-evidence, .nexcode-requirements-qualification'
        ).forEach(element => { element.hidden = true; });
        this.addEventListener(cancel, 'click', () => {
            form.remove();
            void this.refresh();
        });
        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            const requirement: Requirement = {
                id: id.value.trim(),
                statement: statement.value.trim(),
                acceptanceCriteria: this.lines(criteria.value),
                sourceFiles: this.lines(sourceFiles.value),
                tests: this.lines(tests.value)
            };
            void this.saveRequirement(project, requirement, existing?.id, status, save, cancel);
        });
    }

    private createRequirementField(labelText: string, field: HTMLInputElement | HTMLTextAreaElement): HTMLLabelElement {
        const label = document.createElement('label');
        label.className = 'nexcode-requirement-form-field';
        const caption = document.createElement('span');
        caption.textContent = labelText;
        label.append(caption, field);
        return label;
    }

    private lines(value: string): string[] {
        return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    }

    private async saveRequirement(
        project: RootRequirements,
        requirement: Requirement,
        originalId: string | undefined,
        status: HTMLElement,
        save: HTMLButtonElement,
        cancel: HTMLButtonElement
    ): Promise<void> {
        save.disabled = true;
        cancel.disabled = true;
        status.textContent = 'Saving requirement...';
        try {
            const permission = this.permissions.get('workspace-edit');
            if (permission === 'deny') {
                throw new Error('Workspace edits are denied by the Permission Dashboard.');
            }
            if (permission === 'ask' && !window.confirm('Add this requirement to the workspace manifest?')) {
                status.textContent = 'Save cancelled.';
                save.disabled = false;
                cancel.disabled = false;
                return;
            }

            const epoch = this.session.epoch;
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read denied.');
            const manifestUri = project.root.resource.resolve('.nexcode/requirements.json');
            const current = await this.fileService.read(manifestUri);
            if (await sha256(current.value) !== project.manifestSha256) {
                throw new Error('The requirements manifest changed. Refresh the view before editing it.');
            }
            const updatedContent = JSON.stringify({
                ...project.manifest,
                requirements: originalId
                    ? project.manifest.requirements.map(current => current.id === originalId ? requirement : current)
                    : [...project.manifest.requirements, requirement]
            }, null, 2);
            parseRequirementsManifest(updatedContent);
            if (this.isDisposed || this.session.epoch !== epoch || !this.content.contains(status)
                || this.permissions.get('workspace-read') === 'deny' || this.permissions.get('workspace-edit') === 'deny') {
                throw new Error('Workspace or permissions changed. Reload the requirements.');
            }
            await this.fileService.write(manifestUri, updatedContent, { etag: current.etag });
            status.closest('.nexcode-requirement-form')?.remove();
            void this.refresh();
        } catch (error) {
            status.textContent = `Could not save requirement: ${error instanceof Error ? error.message : String(error)}`;
            save.disabled = false;
            cancel.disabled = false;
        }
    }

    private async deleteRequirement(project: RootRequirements, requirementId: string, card: HTMLElement): Promise<void> {
        let status = card.querySelector<HTMLElement>('.nexcode-requirement-card-message');
        if (!status) {
            status = document.createElement('p');
            status.className = 'nexcode-requirement-card-message';
            status.setAttribute('role', 'status');
            card.append(status);
        }
        try {
            if (this.permissions.get('workspace-edit') === 'deny') {
                throw new Error('Workspace edits are denied by the Permission Dashboard.');
            }
            if (!window.confirm(`Delete requirement "${requirementId}" from the workspace manifest?`)) {
                status.textContent = 'Delete cancelled.';
                return;
            }

            const epoch = this.session.epoch;
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read denied.');
            const manifestUri = project.root.resource.resolve('.nexcode/requirements.json');
            const current = await this.fileService.read(manifestUri);
            if (await sha256(current.value) !== project.manifestSha256) {
                throw new Error('The requirements manifest changed. Refresh the view before editing it.');
            }
            const updatedContent = JSON.stringify({
                ...project.manifest,
                requirements: project.manifest.requirements.filter(requirement => requirement.id !== requirementId)
            }, null, 2);
            parseRequirementsManifest(updatedContent);
            if (this.isDisposed || this.session.epoch !== epoch || !this.content.contains(status)
                || this.permissions.get('workspace-read') === 'deny' || this.permissions.get('workspace-edit') === 'deny') {
                throw new Error('Workspace or permissions changed. Reload the requirements.');
            }
            await this.fileService.write(manifestUri, updatedContent, { etag: current.etag });
            void this.refresh();
        } catch (error) {
            status.textContent = `Could not delete requirement: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private appendFileReference(
        container: HTMLElement,
        project: RootRequirements,
        filePath: string,
        label: string,
        accessibleName: string
    ): void {
        if (!project.fileSha256[filePath]) {
            const missing = document.createElement('span');
            missing.className = 'nexcode-requirement-reference-missing';
            missing.textContent = `Missing: ${label}`;
            container.append(missing);
            return;
        }

        const reference = document.createElement('button');
        reference.className = 'nexcode-requirement-reference';
        reference.type = 'button';
        reference.textContent = label;
        reference.setAttribute('aria-label', accessibleName);
        this.addEventListener(reference, 'click', () => {
            void this.openRequirementFile(project.root, filePath);
        });
        container.append(reference);
    }

    private async openRequirementFile(root: FileStat, filePath: string): Promise<void> {
        try {
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read denied.');
            await open(this.openerService, root.resource.resolve(filePath));
        } catch (error) {
            await this.messageService.error(`Could not open requirement reference "${filePath}": ${error instanceof Error ? error.message : String(error)}`);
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
