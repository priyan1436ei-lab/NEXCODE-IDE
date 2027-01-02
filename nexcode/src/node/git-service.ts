import { injectable } from '@theia/core/shared/inversify';
import { execFile } from 'node:child_process';
import { isAbsolute, normalize, resolve } from 'node:path';
import { promisify } from 'node:util';
import { GitResult, GitService, GitStashEntry, GitTrackingStatus } from '../common/git-service';

const execFileAsync = promisify(execFile);

@injectable()
export class GitServiceImpl implements GitService {
    // Only coalesce requests that have not yet started reading. A refresh after a
    // write must never join an older snapshot, even for external filesystem edits.
    private readonly active = new Map<string, Promise<void>>();
    private readonly pending = new Map<string, Promise<GitResult>>();

    async inspect(workspacePath: string): Promise<GitResult> {
        const root = this.resolveWorkspace(workspacePath);
        const pending = this.pending.get(root);
        if (pending) return pending;
        const previous = this.active.get(root) ?? Promise.resolve();
        const next = previous.then(() => {
            this.pending.delete(root);
            return this.readSnapshot(root);
        });
        this.pending.set(root, next);
        // Keep one trailing read per repository. A failed read cannot poison
        // subsequent requests or clear the tail while another read is waiting.
        const release = () => {
            if (this.active.get(root) === tail) this.active.delete(root);
        };
        const tail = next.then(release, release);
        this.active.set(root, tail);
        return next;
    }

    private async readSnapshot(root: string): Promise<GitResult> {
        // Read local refs, status, and remotes concurrently.
        const [refs, statusOutput, remoteOutput] = await Promise.all([
            this.git(root, ['for-each-ref', '--format=%(HEAD)%(refname:short)', 'refs/heads/'], true),
            this.git(root, ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all', '-z'], true),
            this.git(root, ['remote'], true)
        ]);
        const lines = refs.split(/\r?\n/).filter(Boolean);
        const selected = lines.find(line => line.startsWith('*'));
        // Detached and unborn repositories have no selected local ref.
        const branch = selected ? selected.slice(1) : await this.git(root, ['branch', '--show-current']);
        const hasHead = Boolean(selected) || await this.hasHead(root);
        const tracking = hasHead && branch ? await this.readTracking(root) : null;
        const status: Array<{ status: string; path: string }> = [];
        const records = statusOutput.split('\0');
        for (let i = 0; i < records.length; i++) {
            const entry = records[i];
            if (entry.length < 4 || entry[2] !== ' ') {
                continue;
            }
            status.push({ status: entry.slice(0, 2), path: entry.slice(3) });
            // Porcelain -z includes a second, unprefixed source path for renames/copies.
            if (/[RC]/.test(entry.slice(0, 2))) i++;
        }
        const conflicts = status.filter(entry =>
            entry.status.includes('U') || entry.status === 'AA' || entry.status === 'DD'
        );
        const unstaged = status.some(entry => entry.status !== '??' && entry.status[1] !== ' ');
        const staged = status.some(entry => 'AMDRCT'.includes(entry.status[0]) && !conflicts.includes(entry));
        // Keep history and saved-ref details bounded for routine refreshes.
        const [diff, stagedDiff, logOutput, reflogOutput, stashOutput, tagOutput] = await Promise.all([
            unstaged ? this.git(root, ['diff', '--no-ext-diff', '--stat']) : '',
            staged ? this.git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--stat']) : '',
            hasHead ? this.git(root, ['log', '-n', '10', '--pretty=%h %s']) : '',
            hasHead ? this.git(root, ['reflog', '-n', '10', '--pretty=%h %gd %gs']) : '',
            this.git(root, ['stash', 'list', '--format=%gd%x09%H%x09%gs'], true),
            this.git(root, ['for-each-ref', '--count=100', '--sort=-creatordate', '--format=%(refname:short)', 'refs/tags'], true)
        ]);
        const stashes = this.parseStashes(stashOutput);
        return {
            branch: branch || '(detached HEAD)',
            branches: lines.map(line => line.slice(1)),
            remotes: remoteOutput.split(/\r?\n/).filter(Boolean),
            tracking,
            status,
            conflicts,
            diff, stagedDiff,
            log: logOutput.split(/\r?\n/).filter(Boolean),
            reflog: reflogOutput.split(/\r?\n/).filter(Boolean),
            stashes,
            tags: tagOutput.split(/\r?\n/).filter(Boolean)
        };
    }

    async switchBranch(workspacePath: string, branchName: string, allowSwitch: boolean): Promise<string> {
        if (!allowSwitch) {
            throw new Error('Switching Git branches requires explicit confirmation.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const name = await this.validateBranchName(root, branchName);
        await this.git(root, ['switch', '--quiet', '--', name]);
        return name;
    }

    async createBranch(workspacePath: string, branchName: string, allowCreate: boolean): Promise<string> {
        if (!allowCreate) {
            throw new Error('Creating a Git branch requires explicit confirmation.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const name = await this.validateBranchName(root, branchName);
        await this.git(root, ['switch', '--quiet', '--create', name]);
        return name;
    }

    async deleteBranch(workspacePath: string, branchName: string, allowDelete: boolean): Promise<string> {
        if (!allowDelete) {
            throw new Error('Deleting a Git branch requires explicit confirmation.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const name = await this.validateBranchName(root, branchName);
        const currentBranch = await this.git(root, ['branch', '--show-current']);
        if (name === currentBranch) {
            throw new Error('Switch to another branch before deleting the current branch.');
        }
        await this.git(root, ['branch', '--delete', '--', name]);
        return name;
    }

    async resolveMergeConflict(
        workspacePath: string,
        filePath: string,
        side: 'ours' | 'theirs',
        allowResolve: boolean
    ): Promise<string> {
        if (!allowResolve) {
            throw new Error('Resolving a Git conflict requires explicit confirmation.');
        }
        if (side !== 'ours' && side !== 'theirs') {
            throw new Error('Merge conflict side must be ours or theirs.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const gitPath = this.resolveGitPath(filePath);
        const git = await this.readSnapshot(root);
        if (!git.conflicts.some(conflict => conflict.path === gitPath)) {
            throw new Error('Choose a path currently reported as conflicted by Git.');
        }
        try {
            await this.git(root, ['rev-parse', '--verify', 'MERGE_HEAD']);
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 128) {
                throw new Error('Choose a conflict from an active Git merge; this resolution action is for merges only.');
            }
            throw error;
        }
        await this.git(root, ['checkout', side === 'ours' ? '--ours' : '--theirs', '--', gitPath]);
        await this.git(root, ['add', '--', gitPath]);
        return gitPath;
    }

    async commit(workspacePath: string, message: string, allowCommit: boolean): Promise<string> {
        if (!allowCommit) {
            throw new Error('Git commit requires explicit confirmation.');
        }
        const trimmed = message.trim();
        if (!trimmed || trimmed.length > 200) {
            throw new Error('Commit message must contain 1-200 characters.');
        }
        const root = this.resolveWorkspace(workspacePath);
        return this.git(root, ['commit', '-m', trimmed]);
    }

    async fetch(workspacePath: string, allowFetch: boolean): Promise<string> {
        if (!allowFetch) throw new Error('Fetching Git remotes requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const remotes = (await this.git(root, ['remote'], true)).split(/\r?\n/).filter(Boolean);
        if (!remotes.length) throw new Error('This repository has no configured Git remotes.');
        await this.networkGit(root, ['fetch', '--all']);
        return 'Fetched configured Git remotes.';
    }

    async pull(workspacePath: string, allowPull: boolean): Promise<string> {
        if (!allowPull) throw new Error('Pulling Git changes requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        await this.requireUpstream(root);
        const status = await this.git(root, [
            '--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=normal'
        ], true);
        if (status) throw new Error('Commit, stash, or remove local changes before pulling.');
        await this.networkGit(root, ['pull', '--ff-only']);
        return 'Fast-forward pull completed.';
    }

    async push(workspacePath: string, allowPush: boolean): Promise<string> {
        if (!allowPush) throw new Error('Pushing Git changes requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        await this.requireUpstream(root);
        await this.networkGit(root, ['push']);
        return 'Push completed using the configured Git push target.';
    }

    async publishBranch(workspacePath: string, remoteName: string, allowPublish: boolean): Promise<string> {
        if (!allowPublish) throw new Error('Publishing a Git branch requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const remotes = (await this.git(root, ['remote'], true)).split(/\r?\n/).filter(Boolean);
        if (!remotes.includes(remoteName)) {
            throw new Error('Choose a configured Git remote before publishing the branch.');
        }
        const branch = (await this.git(root, ['branch', '--show-current'], true)).trim();
        if (!branch) throw new Error('A detached HEAD cannot be published as the current branch.');
        await this.networkGit(root, ['push', '--set-upstream', '--', remoteName, 'HEAD']);
        return `Published ${branch} to ${remoteName} and configured its upstream.`;
    }

    async stashChanges(workspacePath: string, allowStash: boolean): Promise<string> {
        if (!allowStash) throw new Error('Stashing Git changes requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const snapshot = await this.inspect(root);
        if (!snapshot.status.some(entry => entry.status !== '??')) {
            throw new Error('No tracked changes to stash. Untracked files are left in the worktree.');
        }
        await this.git(root, ['stash', 'push', '--message', `NEXCODE stash ${new Date().toISOString()}`]);
        return 'Stashed tracked changes. Untracked files were left in the worktree.';
    }

    async applyStash(workspacePath: string, stashOid: string, allowApply: boolean): Promise<string> {
        if (!allowApply) throw new Error('Applying a Git stash requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const snapshot = await this.inspect(root);
        const stash = snapshot.stashes.find(entry => entry.oid === stashOid);
        if (!stash) throw new Error('The selected Git stash is no longer available. Refresh and select it again.');
        if (snapshot.status.length) {
            throw new Error('A clean worktree is required before applying a Git stash.');
        }
        await this.git(root, ['stash', 'apply', stash.oid]);
        return `Applied ${stash.ref} (${stash.summary}); the stash entry was retained.`;
    }

    async createTag(workspacePath: string, tagName: string, message: string, allowCreate: boolean): Promise<string> {
        if (!allowCreate) throw new Error('Creating a Git tag requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const name = await this.validateTagName(root, tagName);
        const annotation = message.trim();
        if (!annotation || annotation.length > 500) {
            throw new Error('Annotated tag message must contain 1-500 characters.');
        }
        if (!await this.hasHead(root)) throw new Error('Create a commit before tagging the current HEAD.');
        if (await this.tagExists(root, name)) throw new Error(`Tag "${name}" already exists and will not be overwritten.`);
        await this.git(root, ['tag', '--annotate', '--message', annotation, '--', name, 'HEAD']);
        return `Created annotated tag ${name} at the current HEAD.`;
    }

    async pushTag(workspacePath: string, tagName: string, remoteName: string, allowPush: boolean): Promise<string> {
        if (!allowPush) throw new Error('Pushing a Git tag requires explicit confirmation.');
        const root = this.resolveWorkspace(workspacePath);
        const name = await this.validateTagName(root, tagName);
        const remotes = (await this.git(root, ['remote'], true)).split(/\r?\n/).filter(Boolean);
        if (!remotes.includes(remoteName)) {
            throw new Error('Choose a configured Git remote before pushing the tag.');
        }
        if (!await this.tagExists(root, name)) throw new Error(`Tag "${name}" does not exist.`);
        await this.networkGit(root, ['push', '--', remoteName, `refs/tags/${name}:refs/tags/${name}`]);
        return `Pushed tag ${name} to ${remoteName}.`;
    }

    async diffFile(workspacePath: string, filePath: string, staged: boolean): Promise<string> {
        const root = this.resolveWorkspace(workspacePath);
        const gitPath = this.resolveGitPath(filePath);
        if (!staged) {
            const untracked = await this.git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', gitPath], true);
            if (untracked === gitPath + '\0') {
                // Git represents a new file as a diff against /dev/null, including on Windows.
                try {
                    return await this.git(root, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--', '/dev/null', gitPath]);
                } catch (error) {
                    const result = error as { code?: number; stdout?: string };
                    // --no-index implies --exit-code; one means a difference was found.
                    if (result.code === 1 && result.stdout) return result.stdout;
                    throw error;
                }
            }
        }
        return this.git(root, ['diff', '--no-ext-diff', '--no-textconv', ...(staged ? ['--cached'] : []), '--', gitPath]);
    }

    async stageFile(workspacePath: string, filePath: string, allowStage: boolean): Promise<string> {
        if (!allowStage) {
            throw new Error('Staging a Git file requires explicit confirmation.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const gitPath = this.resolveGitPath(filePath);
        await this.git(root, ['add', '--', gitPath]);
        return gitPath;
    }

    async unstageFile(workspacePath: string, filePath: string, allowUnstage: boolean): Promise<string> {
        if (!allowUnstage) {
            throw new Error('Unstaging a Git file requires explicit confirmation.');
        }
        const root = this.resolveWorkspace(workspacePath);
        const gitPath = this.resolveGitPath(filePath);
        if (await this.hasHead(root)) {
            await this.git(root, ['reset', '-q', 'HEAD', '--', gitPath]);
        } else {
            await this.git(root, ['rm', '--cached', '--', gitPath]);
        }
        return gitPath;
    }

    private resolveWorkspace(workspacePath: string): string {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        return normalize(resolve(workspacePath));
    }

    private async hasHead(root: string): Promise<boolean> {
        try {
            await this.git(root, ['rev-parse', '--verify', 'HEAD']);
            return true;
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 128) {
                return false;
            }
            throw error;
        }
    }

    private async requireUpstream(root: string): Promise<void> {
        try {
            await this.git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 128) {
                throw new Error('The current branch has no Git upstream. Configure a tracking branch first.');
            }
            throw error;
        }
    }

    private async readTracking(root: string): Promise<GitTrackingStatus | null> {
        let name: string;
        try {
            name = await this.git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 128) return null;
            throw error;
        }

        const counts = await this.git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']);
        const [ahead, behind] = counts.split(/\s+/).map(Number);
        if (!Number.isSafeInteger(ahead) || !Number.isSafeInteger(behind)) {
            throw new Error('Git returned invalid upstream status.');
        }
        return { name, ahead, behind };
    }

    private parseStashes(output: string): GitStashEntry[] {
        const entries: GitStashEntry[] = [];
        for (const line of output.split(/\r?\n/)) {
            const firstTab = line.indexOf('\t');
            const secondTab = firstTab < 0 ? -1 : line.indexOf('\t', firstTab + 1);
            if (firstTab < 0 || secondTab < 0) continue;
            const ref = line.slice(0, firstTab);
            const oid = line.slice(firstTab + 1, secondTab);
            if (!/^stash@\{\d+\}$/.test(ref) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(oid)) continue;
            const summary = line.slice(secondTab + 1).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
            entries.push({ ref, oid, summary });
        }
        return entries;
    }

    private async networkGit(root: string, args: string[]): Promise<void> {
        try {
            await this.git(root, args);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Git network operation failed.';
            const sanitized = message
                .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[redacted]@')
                .replace(/((?:access[_-]?token|password|token)=)[^&\s]+/gi, '$1[redacted]');
            throw new Error(sanitized);
        }
    }

    private resolveGitPath(filePath: string): string {
        if (!filePath.trim() || filePath.includes('\0') || filePath.startsWith('/') || filePath.startsWith('\\')
            || /^[A-Za-z]:/.test(filePath)
            || filePath.split(/[\\/]/).some(segment => !segment || segment === '.' || segment === '..')) {
            throw new Error('Git file path must be a non-empty workspace-relative path without traversal segments.');
        }
        return filePath.replace(/\\/g, '/');
    }

    private async validateBranchName(root: string, branchName: string): Promise<string> {
        const name = branchName.trim();
        if (!name || name !== branchName) {
            throw new Error('Branch name must not be empty or have surrounding whitespace.');
        }
        try {
            await this.git(root, ['check-ref-format', '--branch', name]);
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 128
                && 'stderr' in error && typeof error.stderr === 'string'
                && error.stderr.includes('not a valid branch name')) {
                throw new Error('Branch name is not a valid Git branch.');
            }
            throw error;
        }
        return name;
    }

    private async validateTagName(root: string, tagName: string): Promise<string> {
        const name = tagName.trim();
        if (!name || name !== tagName || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
            throw new Error('Tag name must be 1-120 characters without surrounding whitespace or control characters.');
        }
        try {
            await this.git(root, ['check-ref-format', `refs/tags/${name}`]);
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) {
                throw new Error('Tag name is not a valid Git ref.');
            }
            throw error;
        }
        return name;
    }

    private async tagExists(root: string, tagName: string): Promise<boolean> {
        try {
            await this.git(root, ['show-ref', '--verify', '--quiet', `refs/tags/${tagName}`]);
            return true;
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) return false;
            throw error;
        }
    }

    private async git(cwd: string, args: string[], preserveWhitespace = false): Promise<string> {
        const readOnly = ['--no-optional-locks', 'check-ref-format', 'for-each-ref', 'diff', 'log',
            'rev-list', 'rev-parse', 'ls-files', 'show-ref'].includes(args[0])
            || (args[0] === 'branch' && args[1] === '--show-current');
        const network = ['fetch', 'pull', 'push'].includes(args[0]);
        try {
            const output = await execFileAsync('git', ['--literal-pathspecs', ...args], {
                cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024,
                timeout: readOnly ? 30000 : network ? 120000 : 0
            });
            return preserveWhitespace ? output.stdout : output.stdout.trim();
        } catch (error) {
            if (readOnly && error instanceof Error && 'code' in error) {
                if (error.code === 'ENOENT') throw new Error('Git or the project folder was not found. Check Git on PATH and reopen the folder.');
                if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('Git output exceeded 10 MiB. Narrow the changes and refresh.');
                if ('killed' in error && error.killed) throw new Error('Git took over 30 seconds. Check the project drive and refresh.');
            }
            if (network && error instanceof Error && 'killed' in error && error.killed) {
                throw new Error('Git network operation exceeded two minutes. Check the remote and retry.');
            }
            throw error;
        }
    }
}
