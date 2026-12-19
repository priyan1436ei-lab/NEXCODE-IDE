import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget, open, OpenerService } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';
import { GitService, gitServicePath } from '../common/git-service';
import { CheckpointService } from '../common/checkpoint-service';
import { RemoteConnectionProvider, ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';

@injectable()
export class GitWidget extends BaseWidget {
    static readonly ID = 'nexcode.git';
    private readonly git: GitService;

    constructor(
        @inject(RemoteConnectionProvider) provider: ServiceConnectionProvider,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(OpenerService) private readonly openerService: OpenerService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(CheckpointService) private readonly checkpoints: CheckpointService
    ) {
        super();
        this.git = provider.createProxy<GitService>(gitServicePath);
        this.id = GitWidget.ID;
        this.title.label = 'Git';
        this.title.caption = 'Status, diff, log and local commits';
        this.title.iconClass = 'codicon codicon-source-control';
        this.addClass('nexcode-git-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-git-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Version Control';
        const newBranchName = document.createElement('input');
        newBranchName.setAttribute('aria-label', 'New Git branch');
        newBranchName.placeholder = 'New branch name';
        const createBranch = document.createElement('button');
        createBranch.className = 'theia-button';
        createBranch.type = 'button';
        createBranch.textContent = 'Create Branch';
        const branch = document.createElement('select');
        branch.setAttribute('aria-label', 'Git branch');
        const switchBranch = document.createElement('button');
        switchBranch.className = 'theia-button';
        switchBranch.type = 'button';
        switchBranch.textContent = 'Switch Branch';
        const deleteBranch = document.createElement('button');
        deleteBranch.className = 'theia-button';
        deleteBranch.type = 'button';
        deleteBranch.textContent = 'Delete Selected Branch';
        const refresh = document.createElement('button');
        refresh.className = 'theia-button';
        refresh.type = 'button';
        refresh.textContent = 'Refresh';
        const filePath = document.createElement('input');
        filePath.setAttribute('aria-label', 'Git file path');
        filePath.placeholder = 'Workspace-relative file path';
        const stagedDiffLabel = document.createElement('label');
        const stagedDiff = document.createElement('input');
        stagedDiff.type = 'checkbox';
        stagedDiff.setAttribute('aria-label', 'Review staged diff');
        stagedDiffLabel.append(stagedDiff, document.createTextNode('Review staged diff'));
        const reviewDiff = document.createElement('button');
        reviewDiff.className = 'theia-button';
        reviewDiff.type = 'button';
        reviewDiff.textContent = 'Review Diff';
        const openFile = document.createElement('button');
        openFile.className = 'theia-button';
        openFile.type = 'button';
        openFile.textContent = 'Open Selected File';
        const resolveOurs = document.createElement('button');
        resolveOurs.className = 'theia-button';
        resolveOurs.type = 'button';
        resolveOurs.textContent = 'Resolve with Current Branch';
        const resolveTheirs = document.createElement('button');
        resolveTheirs.className = 'theia-button';
        resolveTheirs.type = 'button';
        resolveTheirs.textContent = 'Resolve with Incoming Branch';
        const stage = document.createElement('button');
        stage.className = 'theia-button';
        stage.type = 'button';
        stage.textContent = 'Stage File';
        const unstage = document.createElement('button');
        unstage.className = 'theia-button';
        unstage.type = 'button';
        unstage.textContent = 'Unstage File';
        const commitInput = document.createElement('input');
        commitInput.setAttribute('aria-label', 'Commit message');
        commitInput.placeholder = 'Commit message';
        const commit = document.createElement('button');
        commit.className = 'theia-button';
        commit.type = 'button';
        commit.textContent = 'Commit Staged';
        const status = document.createElement('p');
        status.className = 'nexcode-git-status';
        status.setAttribute('role', 'status');
        const result = document.createElement('pre');
        result.className = 'nexcode-git-result';
        content.append(heading, newBranchName, createBranch, branch, switchBranch, deleteBranch, refresh, filePath, stagedDiffLabel, reviewDiff, openFile, resolveOurs, resolveTheirs, stage, unstage, commitInput, commit, status, result);
        this.node.append(content);

        this.addEventListener(refresh, 'click', () => void this.refreshGit(status, result, branch));
        this.addEventListener(createBranch, 'click', () => void this.createBranch(newBranchName.value, status, result, branch));
        this.addEventListener(switchBranch, 'click', () => void this.switchBranch(branch.value, status, result, branch));
        this.addEventListener(deleteBranch, 'click', () => void this.deleteBranch(branch.value, status, result, branch));
        this.addEventListener(reviewDiff, 'click', () => void this.reviewFileDiff(filePath.value, stagedDiff.checked, status, result));
        this.addEventListener(openFile, 'click', () => void this.openSelectedFile(filePath.value, status));
        this.addEventListener(resolveOurs, 'click', () => void this.resolveMergeConflict(filePath.value, 'ours', status, result, branch));
        this.addEventListener(resolveTheirs, 'click', () => void this.resolveMergeConflict(filePath.value, 'theirs', status, result, branch));
        this.addEventListener(stage, 'click', () => void this.stageFile(filePath.value, status, result));
        this.addEventListener(unstage, 'click', () => void this.unstageFile(filePath.value, status, result));
        this.addEventListener(commit, 'click', () => void this.commitStaged(commitInput.value, status, result));
        void this.refreshGit(status, result, branch);
    }

    private async root(): Promise<string | undefined> {
        await this.workspaceService.ready;
        const roots = await this.workspaceService.roots;
        return roots[0]?.resource.path.fsPath();
    }

    private async refreshGit(status: HTMLElement, result: HTMLElement, branch: HTMLSelectElement): Promise<void> {
        status.textContent = 'Reading Git state...';
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const git = await this.git.inspect(root);
            const selectedBranch = branch.value;
            branch.replaceChildren(...git.branches.map(name => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                return option;
            }));
            branch.value = git.branches.includes(selectedBranch) ? selectedBranch : git.branch;
            const statusLines = git.status.map(entry => `${entry.status} ${entry.path}`);
            const sections = [
                'BRANCH',
                git.branch,
                '',
                'STATUS',
                statusLines.length > 0 ? statusLines.join('\n') : 'clean',
                '',
                'CONFLICTS',
                git.conflicts.length > 0
                    ? git.conflicts.map(entry => `${entry.status} ${entry.path}`).join('\n')
                    : 'none',
                '',
                'DIFF STAT',
                git.diff || 'no unstaged diff',
                '',
                'RECENT COMMITS',
                git.log.length > 0 ? git.log.join('\n') : 'no commits'
            ];
            result.textContent = sections.join('\n');
            const conflictSummary = git.conflicts.length > 0
                ? ` • ${git.conflicts.length} conflict${git.conflicts.length === 1 ? '' : 's'}`
                : '';
            status.textContent = `On ${git.branch} • ${git.status.length} changed path${git.status.length === 1 ? '' : 's'}${conflictSummary}`;
        } catch (error) {
            status.textContent = `Git inspection failed: ${error instanceof Error ? error.message : String(error)}`;
            result.textContent = '';
        }
    }

    private async switchBranch(branchName: string, status: HTMLElement, result: HTMLElement, branch: HTMLSelectElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!branchName || !window.confirm(`Switch to Git branch?\n\n${branchName}\n\nGit may refuse if local changes would be overwritten.`)) {
            status.textContent = 'Branch switch cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const switched = await this.git.switchBranch(root, branchName, true);
            await this.refreshGit(status, result, branch);
            status.textContent = `Switched to ${switched}.`;
        } catch (error) {
            status.textContent = `Branch switch failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async createBranch(branchName: string, status: HTMLElement, result: HTMLElement, branch: HTMLSelectElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!branchName || !window.confirm(`Create and switch to this Git branch?\n\n${branchName}`)) {
            status.textContent = 'Branch creation cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const created = await this.git.createBranch(root, branchName, true);
            await this.refreshGit(status, result, branch);
            branch.value = created;
            status.textContent = `Created and switched to ${created}.`;
        } catch (error) {
            status.textContent = `Branch creation failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async deleteBranch(branchName: string, status: HTMLElement, result: HTMLElement, branch: HTMLSelectElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!branchName || !window.confirm(`Delete this merged local Git branch?\n\n${branchName}\n\nUnmerged branches will be kept.`)) {
            status.textContent = 'Branch deletion cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const deleted = await this.git.deleteBranch(root, branchName, true);
            await this.refreshGit(status, result, branch);
            status.textContent = `Deleted branch ${deleted}.`;
        } catch (error) {
            status.textContent = `Branch deletion failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async commitStaged(message: string, status: HTMLElement, result: HTMLElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!window.confirm(`Commit staged files with message:\n\n${message}`)) {
            status.textContent = 'Commit cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const output = await this.git.commit(root, message, true);
            status.textContent = 'Commit completed.';
            result.textContent = output;
        } catch (error) {
            status.textContent = `Commit failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async reviewFileDiff(filePath: string, staged: boolean, status: HTMLElement, result: HTMLElement): Promise<void> {
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const diff = await this.git.diffFile(root, filePath, staged);
            result.textContent = diff || `No ${staged ? 'staged' : 'unstaged'} diff for ${filePath}.`;
            status.textContent = `Reviewed ${staged ? 'staged' : 'unstaged'} diff for ${filePath}.`;
        } catch (error) {
            status.textContent = `Diff review failed: ${error instanceof Error ? error.message : String(error)}`;
            result.textContent = '';
        }
    }

    private async openSelectedFile(filePath: string, status: HTMLElement): Promise<void> {
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const git = await this.git.inspect(root);
            if (!git.status.some(entry => entry.path === filePath)) {
                throw new Error('Choose a path currently reported by Git status.');
            }
            const roots = await this.workspaceService.roots;
            const workspaceRoot = roots.find(entry => entry.resource.path.fsPath() === root);
            if (!workspaceRoot) {
                throw new Error('The Git folder is not an open workspace folder.');
            }
            await open(this.openerService, workspaceRoot.resource.resolve(filePath));
            status.textContent = git.conflicts.some(entry => entry.path === filePath)
                ? `Opened conflicted file ${filePath}. Resolve conflict markers, then stage the file.`
                : `Opened ${filePath} in the editor.`;
        } catch (error) {
            status.textContent = `Could not open Git file: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async resolveMergeConflict(
        filePath: string,
        side: 'ours' | 'theirs',
        status: HTMLElement,
        result: HTMLElement,
        branch: HTMLSelectElement
    ): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!window.confirm(`Replace the entire conflicted file with the ${side === 'ours' ? 'current branch' : 'incoming branch'} version and stage it?\n\n${filePath}\n\nA workspace checkpoint will be created first.`)) {
            status.textContent = 'Conflict resolution cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const checkpoint = await this.checkpoints.createCheckpoint(root, `git-conflict-${Date.now()}`);
            const resolvedPath = await this.git.resolveMergeConflict(root, filePath, side, true);
            await this.refreshGit(status, result, branch);
            status.textContent = `Resolved ${resolvedPath} with the ${side === 'ours' ? 'current' : 'incoming'} branch version and staged it. Checkpoint: ${checkpoint.id}`;
        } catch (error) {
            status.textContent = `Conflict resolution failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async stageFile(filePath: string, status: HTMLElement, result: HTMLElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!window.confirm(`Stage this workspace-relative file in Git?\n\n${filePath}`)) {
            status.textContent = 'Staging cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const stagedPath = await this.git.stageFile(root, filePath, true);
            const branch = this.node.querySelector<HTMLSelectElement>('select[aria-label="Git branch"]');
            if (branch) {
                await this.refreshGit(status, result, branch);
            }
            status.textContent = `Staged ${stagedPath}.`;
        } catch (error) {
            status.textContent = `Staging failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async unstageFile(filePath: string, status: HTMLElement, result: HTMLElement): Promise<void> {
        if (this.permissions.get('workspace-edit') === 'deny') {
            status.textContent = 'Blocked: workspace edit permission is denied.';
            return;
        }
        if (!window.confirm(`Remove this file from the Git index without changing its working-tree contents?\n\n${filePath}`)) {
            status.textContent = 'Unstaging cancelled.';
            return;
        }
        try {
            const root = await this.root();
            if (!root) {
                status.textContent = 'Open a Git workspace.';
                return;
            }
            const unstagedPath = await this.git.unstageFile(root, filePath, true);
            const branch = this.node.querySelector<HTMLSelectElement>('select[aria-label="Git branch"]');
            if (branch) {
                await this.refreshGit(status, result, branch);
            }
            status.textContent = `Unstaged ${unstagedPath}.`;
        } catch (error) {
            status.textContent = `Unstaging failed: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}
