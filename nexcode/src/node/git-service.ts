import { injectable } from '@theia/core/shared/inversify';
import { execFile } from 'node:child_process';
import { isAbsolute, normalize, resolve } from 'node:path';
import { promisify } from 'node:util';
import { GitResult, GitService } from '../common/git-service';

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
        // Read HEAD alongside local refs. Keep the two independent reads bounded.
        const [refs, statusOutput] = await Promise.all([
            this.git(root, ['for-each-ref', '--format=%(HEAD)%(refname:short)', 'refs/heads/'], true),
            this.git(root, ['--no-optional-locks', 'status', '--porcelain=v1', '--untracked-files=all', '-z'], true)
        ]);
        const lines = refs.split(/\r?\n/).filter(Boolean);
        const selected = lines.find(line => line.startsWith('*'));
        // Detached and unborn repositories have no selected local ref.
        const branch = selected ? selected.slice(1) : await this.git(root, ['branch', '--show-current']);
        const hasHead = Boolean(selected) || await this.hasHead(root);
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
        const [diff, stagedDiff, logOutput] = await Promise.all([
            unstaged ? this.git(root, ['diff', '--no-ext-diff', '--stat']) : '',
            staged ? this.git(root, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--stat']) : '',
            hasHead ? this.git(root, ['log', '-n', '10', '--pretty=%h %s']) : ''
        ]);
        return {
            branch: branch || '(detached HEAD)',
            branches: lines.map(line => line.slice(1)),
            status,
            conflicts,
            diff, stagedDiff,
            log: logOutput.split(/\r?\n/).filter(Boolean)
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

    private async git(cwd: string, args: string[], preserveWhitespace = false): Promise<string> {
        const readOnly = ['--no-optional-locks', 'for-each-ref', 'diff', 'log', 'rev-parse', 'ls-files'].includes(args[0])
            || (args[0] === 'branch' && args[1] === '--show-current');
        try {
            const output = await execFileAsync('git', ['--literal-pathspecs', ...args], {
                cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024, timeout: readOnly ? 30000 : 0
            });
            return preserveWhitespace ? output.stdout : output.stdout.trim();
        } catch (error) {
            if (readOnly && error instanceof Error && 'code' in error) {
                if (error.code === 'ENOENT') throw new Error('Git or the project folder was not found. Check Git on PATH and reopen the folder.');
                if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('Git output exceeded 10 MiB. Narrow the changes and refresh.');
                if ('killed' in error && error.killed) throw new Error('Git took over 30 seconds. Check the project drive and refresh.');
            }
            throw error;
        }
    }
}
