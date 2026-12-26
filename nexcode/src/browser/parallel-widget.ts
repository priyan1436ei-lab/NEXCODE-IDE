import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';
import { ParallelService, RealityResult } from '../common/parallel-service';

@injectable()
export class ParallelWidget extends BaseWidget {
    static readonly ID = 'nexcode.parallel';

    constructor(
        @inject(ParallelService) private readonly parallel: ParallelService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(WorkspaceTrustService) private readonly trust: WorkspaceTrustService,
        @inject(PermissionService) private readonly permissions: PermissionService
    ) {
        super();
        this.id = ParallelWidget.ID;
        this.title.label = 'Parallel Reality';
        this.title.caption = 'Compare isolated implementation realities';
        this.title.iconClass = 'codicon codicon-library';
        this.addClass('nexcode-parallel-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-parallel-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Parallel Reality Engine';
        const note = document.createElement('p');
        note.className = 'nexcode-parallel-note';
        note.textContent = 'Alternatives use detached Git worktrees. They are isolated for comparison, not security sandboxes.';

        const form = document.createElement('form');
        form.className = 'nexcode-parallel-form';
        const names = document.createElement('input');
        names.value = 'implementation-a,implementation-b';
        names.setAttribute('aria-label', 'Reality names');
        const testFile = document.createElement('input');
        testFile.value = 'test/attendance.test.js';
        testFile.setAttribute('aria-label', 'Shared test file');
        const run = document.createElement('button');
        run.className = 'theia-button';
        run.type = 'submit';
        run.textContent = 'Create and Compare';
        form.append(names, testFile, run);

        const status = document.createElement('p');
        status.className = 'nexcode-parallel-status';
        status.setAttribute('role', 'status');
        const results = document.createElement('div');
        results.className = 'nexcode-parallel-results';

        const manage = document.createElement('section');
        manage.className = 'nexcode-parallel-manage';
        const manageHeading = document.createElement('h3');
        manageHeading.textContent = 'Retained realities';
        const realitySelect = document.createElement('select');
        realitySelect.setAttribute('aria-label', 'Retained reality worktrees');
        realitySelect.multiple = true;
        realitySelect.size = 5;
        const manageActions = document.createElement('div');
        manageActions.className = 'nexcode-parallel-actions';
        const refresh = document.createElement('button');
        refresh.className = 'theia-button';
        refresh.type = 'button';
        refresh.textContent = 'Refresh Realities';
        const remove = document.createElement('button');
        remove.className = 'theia-button';
        remove.type = 'button';
        remove.textContent = 'Remove Selected';
        remove.disabled = true;
        const compare = document.createElement('button');
        compare.className = 'theia-button';
        compare.type = 'button';
        compare.textContent = 'Compare Selected';
        manageActions.append(refresh, compare, remove);
        const manageStatus = document.createElement('p');
        manageStatus.className = 'nexcode-parallel-status';
        manageStatus.setAttribute('role', 'status');
        manage.append(manageHeading, realitySelect, manageActions, manageStatus);

        content.append(heading, note, form, status, results, manage);
        this.node.append(content);

        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            void this.runComparison(names.value, testFile.value, status, results);
        });
        this.addEventListener(refresh, 'click', () => {
            void this.refreshRealities(realitySelect, remove, manageStatus);
        });
        this.addEventListener(compare, 'click', async () => {
            const paths = Array.from(realitySelect.selectedOptions, option => option.value);
            if (paths.length < 2 || paths.length > 5) {
                manageStatus.textContent = 'Select two to five worktrees to compare.';
                return;
            }
            if (this.permissions.get('shell') === 'deny' || !window.confirm('Run the shared test against these trusted, edited alternatives? Worktrees are not security sandboxes.')) {
                manageStatus.textContent = 'Comparison blocked or cancelled.';
                return;
            }
            compare.disabled = true;
            try {
                if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
                await this.workspaceService.ready;
                const roots = await this.workspaceService.roots;
                if (this.isDisposed || roots.length !== 1) {
                    throw new Error('Open one Git workspace folder first.');
                }
                const comparisons = await this.parallel.compareRealities(roots[0].resource.path.fsPath(), paths, testFile.value);
                this.renderResults(comparisons, results);
                const comparable = comparisons.every(result => result.testSha256 && result.testSha256 === comparisons[0].testSha256);
                manageStatus.textContent = comparable ? 'Compared retained alternatives using matching test-file hashes.' : 'Results are not directly comparable: test inputs differ or could not be hashed.';
            } catch (error) {
                manageStatus.textContent = 'Comparison failed: ' + String(error);
            } finally {
                compare.disabled = false;
            }
        });
        this.addEventListener(remove, 'click', () => {
            void this.removeReality(realitySelect, remove, manageStatus);
        });
    }

    private async runComparison(namesText: string, testFile: string, status: HTMLElement, results: HTMLElement): Promise<void> {
        status.textContent = 'Creating and comparing realities...';
        results.replaceChildren();
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (this.permissions.get('shell') === 'deny') {
                throw new Error('Shell access is denied by the Permission Dashboard.');
            }
            if (!window.confirm('Create detached Git worktrees and run the declared test file in each reality?')) {
                status.textContent = 'Comparison cancelled.';
                return;
            }
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (this.isDisposed || roots.length !== 1) {
                status.textContent = 'Open one Git workspace folder first.';
                return;
            }
            const names = namesText.split(',').map(name => name.trim()).filter(Boolean);
            if (names.length < 2 || names.length > 5) {
                status.textContent = 'Enter between 2 and 5 comma-separated reality names.';
                return;
            }
            const comparisons = await this.parallel.createRealities(roots[0].resource.path.fsPath(), names, testFile);
            this.renderResults(comparisons, results);
            status.textContent = `Compared ${comparisons.length} realities.`;
        } catch (error) {
            status.textContent = `Comparison failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async refreshRealities(select: HTMLSelectElement, remove: HTMLButtonElement, status: HTMLElement): Promise<boolean> {
        status.textContent = 'Loading retained realities...';
        select.replaceChildren();
        remove.disabled = true;
        try {
            if (this.permissions.get('shell') === 'deny') {
                throw new Error('Shell access is denied by the Permission Dashboard.');
            }
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (this.isDisposed || roots.length !== 1) {
                throw new Error('Open one Git workspace folder first.');
            }
            const realities = await this.parallel.listRealities(roots[0].resource.path.fsPath());
            select.replaceChildren();
            for (const reality of realities) {
                const option = document.createElement('option');
                option.value = reality.path;
                option.textContent = `${reality.name} — ${reality.path}`;
                select.append(option);
            }
            remove.disabled = realities.length === 0;
            status.textContent = realities.length === 0 ? 'No retained reality worktrees found.' : `Found ${realities.length} retained worktrees.`;
            return true;
        } catch (error) {
            status.textContent = `Could not load realities: ${error instanceof Error ? error.message : String(error)}`;
            return false;
        }
    }

    private async removeReality(select: HTMLSelectElement, remove: HTMLButtonElement, status: HTMLElement): Promise<void> {
        const realityPath = select.value;
        if (!realityPath || select.selectedOptions.length !== 1) {
            status.textContent = 'Select a reality worktree first.';
            return;
        }
        if (this.permissions.get('delete') === 'deny') {
            status.textContent = 'Deletion is denied by the Permission Dashboard.';
            return;
        }
        if (!window.confirm(`Remove this worktree and its files?\n${realityPath}\nGit will refuse if it contains uncommitted changes.`)) {
            status.textContent = 'Removal cancelled.';
            return;
        }
        status.textContent = 'Removing reality worktree...';
        remove.disabled = true;
        try {
            if (!await this.trust.getWorkspaceTrust()) { throw new Error('This action requires a trusted workspace.'); }
            if (this.permissions.get('shell') === 'deny') {
                throw new Error('Shell access is denied by the Permission Dashboard.');
            }
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (this.isDisposed || roots.length !== 1) {
                throw new Error('Open one Git workspace folder first.');
            }
            await this.parallel.removeReality(roots[0].resource.path.fsPath(), realityPath);
            const refreshed = await this.refreshRealities(select, remove, status);
            if (refreshed) {
                status.textContent = 'Reality worktree removed.';
            } else {
                status.textContent = `Reality worktree removed, but refresh failed: ${status.textContent}`;
            }
        } catch (error) {
            remove.disabled = false;
            status.textContent = `Could not remove reality: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private renderResults(comparisons: RealityResult[], container: HTMLElement): void {
        container.replaceChildren();
        for (const result of comparisons) {
            const card = document.createElement('article');
            card.className = 'nexcode-parallel-result';
            const title = document.createElement('h3');
            title.textContent = `${result.name} • exit ${result.exitCode}`;
            const details = document.createElement('p');
            details.textContent = `${result.durationMs} ms • ${result.environment.nodeVersion} • ${result.environment.platform}/${result.environment.architecture}`;
            const provenance = document.createElement('p');
            provenance.textContent = `Commit ${result.revision.slice(0, 12)} • ${result.command.join(' ')}`;
            const output = document.createElement('pre');
            output.textContent = result.stdout || result.stderr || 'No process output.';
            const hash = document.createElement('p');
            hash.textContent = 'Test SHA-256: ' + (result.testSha256 ?? 'Unavailable');
            card.append(title, details, provenance, hash, output);
            container.append(card);
        }
    }
}
