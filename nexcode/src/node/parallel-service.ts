import { injectable } from '@theia/core/shared/inversify';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { ParallelService, RealityResult, RealityWorktree } from '../common/parallel-service';

const execFileAsync = promisify(execFile);

@injectable()
export class ParallelServiceImpl implements ParallelService {
    async createRealities(workspacePath: string, names: string[], testFile: string): Promise<RealityResult[]> {
        const root = this.workspaceRoot(workspacePath);
        const testRelative = this.safeRelative(testFile);
        const safeNames = names.map(name => this.safeName(name));
        if (new Set(safeNames).size !== safeNames.length) {
            throw new Error('Reality names must be unique within a comparison.');
        }
        const revision = (await execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], {
            cwd: root,
            windowsHide: true
        })).stdout.trim();
        const command = ['node', '--test', testRelative];
        const environment = {
            nodeVersion: process.version,
            platform: process.platform,
            architecture: process.arch
        };
        const basePath = this.realitiesRoot(root, true);
        if (!basePath) {
            throw new Error('Could not create the NEXCODE realities directory.');
        }
        const realitiesRoot = join(basePath, randomUUID());
        mkdirSync(realitiesRoot, { recursive: true });
        const results: RealityResult[] = [];

        for (const safeName of safeNames) {
            const realityPath = join(realitiesRoot, safeName);
            await execFileAsync('git', ['worktree', 'add', '--detach', realityPath, revision], { cwd: root, windowsHide: true });

            const started = Date.now();
            let exitCode = 0;
            let stdout = '';
            let stderr = '';
            try {
                const output = await execFileAsync(process.execPath, command.slice(1), {
                    cwd: realityPath,
                    windowsHide: true,
                    timeout: 120_000
                });
                stdout = output.stdout;
                stderr = output.stderr;
            } catch (error) {
                const execution = error as { code?: number | string; stdout?: string; stderr?: string };
                exitCode = typeof execution.code === 'number' ? execution.code : 1;
                stdout = execution.stdout ?? '';
                stderr = execution.stderr ?? '';
            }
            results.push({
                name: safeName,
                path: realityPath,
                revision,
                command,
                environment,
                exitCode,
                durationMs: Date.now() - started,
                stdout,
                stderr
            });
        }
        return results;
    }

    async listRealities(workspacePath: string): Promise<RealityWorktree[]> {
        const root = this.workspaceRoot(workspacePath);
        const realitiesRoot = this.realitiesRoot(root, false);
        if (!realitiesRoot) {
            return [];
        }
        const output = await execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd: root, windowsHide: true });
        const paths = output.stdout.split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length));
        const realities: RealityWorktree[] = [];
        for (const worktreePath of paths) {
            const resolvedPath = resolve(worktreePath);
            if (!this.isWithin(realitiesRoot, resolvedPath)) {
                continue;
            }
            if (existsSync(resolvedPath)) {
                const actualPath = realpathSync(resolvedPath);
                if (this.isWithin(realitiesRoot, actualPath)) {
                    realities.push({ name: basename(actualPath), path: actualPath });
                }
            }
        }
        return realities;
    }

    async removeReality(workspacePath: string, realityPath: string): Promise<void> {
        const root = this.workspaceRoot(workspacePath);
        const realitiesRoot = this.realitiesRoot(root, false);
        if (!realitiesRoot || !isAbsolute(realityPath)) {
            throw new Error('Select a NEXCODE reality worktree to remove.');
        }
        const selectedPath = realpathSync(resolve(realityPath));
        if (!this.isWithin(realitiesRoot, selectedPath)) {
            throw new Error('Only worktrees under .nexcode/realities can be removed here.');
        }
        const realities = await this.listRealities(root);
        if (!realities.some(reality => this.samePath(reality.path, selectedPath))) {
            throw new Error('The selected path is not a registered NEXCODE reality worktree.');
        }
        await execFileAsync('git', ['worktree', 'remove', selectedPath], { cwd: root, windowsHide: true });
    }

    private workspaceRoot(workspacePath: string): string {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        return normalize(realpathSync(resolve(workspacePath)));
    }

    private realitiesRoot(workspaceRoot: string, create: boolean): string | undefined {
        let current = workspaceRoot;
        for (const segment of ['.nexcode', 'realities']) {
            current = join(current, segment);
            if (!existsSync(current)) {
                if (!create) {
                    return undefined;
                }
                mkdirSync(current);
            }
            const stats = lstatSync(current);
            if (!stats.isDirectory() || stats.isSymbolicLink()) {
                throw new Error('The NEXCODE realities directory must not contain symbolic links.');
            }
            current = realpathSync(current);
            if (!this.isWithin(workspaceRoot, current)) {
                throw new Error('The NEXCODE realities directory must stay inside the workspace.');
            }
        }
        return current;
    }

    private isWithin(parent: string, candidate: string): boolean {
        const pathFromParent = relative(parent, candidate);
        return pathFromParent !== '' && pathFromParent !== '..'
            && !pathFromParent.startsWith(`..${sep}`) && !isAbsolute(pathFromParent);
    }

    private samePath(left: string, right: string): boolean {
        return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
    }

    private safeName(name: string): string {
        const trimmed = name.trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed) || trimmed.length > 64) {
            throw new Error('Reality names must be short alphanumeric names.');
        }
        return trimmed;
    }

    private safeRelative(file: string): string {
        const normalized = normalize(file);
        if (normalized.startsWith('..') || isAbsolute(normalized) || normalized.includes('\\') && normalized.includes('/')) {
            throw new Error('Test file must be workspace-relative.');
        }
        return normalized.split('\\').join('/');
    }
}
