import { injectable } from '@theia/core/shared/inversify';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { ParallelService, RealityResult, RealityWorktree } from '../common/parallel-service';

const execFileAsync = promisify(execFile);

@injectable()
export class ParallelServiceImpl implements ParallelService {
    async createRealities(workspacePath: string, names: string[], testFile: string): Promise<RealityResult[]> {
        const root = this.workspaceRoot(workspacePath);
        const testRelative = this.safeRelative(testFile);
        if (!Array.isArray(names) || names.length < 1 || names.length > 5) {
            throw new Error('Provide one to five reality names.');
        }
        const safeNames = names.map(name => this.safeName(name));
        if (new Set(safeNames.map(name => name.toLowerCase())).size !== safeNames.length) {
            throw new Error('Reality names must be unique within a comparison.');
        }
        const revision = (await execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], {
            cwd: root,
            windowsHide: true
        })).stdout.trim();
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

            results.push(await this.runReality(safeName, realpathSync.native(realityPath), revision, testRelative));
        }
        return results;
    }

    // Repeat the exact command against edited retained worktrees rather than
    // creating identical copies of HEAD on every comparison.
    async compareRealities(workspacePath: string, realityPaths: string[], testFile: string): Promise<RealityResult[]> {
        const root = this.workspaceRoot(workspacePath);
        const testRelative = this.safeRelative(testFile);
        if (!Array.isArray(realityPaths) || realityPaths.length < 2 || realityPaths.length > 5) {
            throw new Error('Select two to five retained realities.');
        }
        const registered = await this.listRealities(root);
        const selected = realityPaths.map(path => {
            const canonical = this.canonicalRegisteredPath(path);
            const reality = registered.find(item => this.samePath(item.path, canonical));
            if (!reality) {
                throw new Error('Only registered reality worktrees can be compared.');
            }
            return reality;
        });
        if (new Set(selected.map(item => item.path)).size !== selected.length) {
            throw new Error('Select distinct realities.');
        }
        const results: RealityResult[] = [];
        for (const item of selected) {
            const revision = (await execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: item.path, windowsHide: true })).stdout.trim();
            results.push(await this.runReality(item.name, item.path, revision, testRelative));
        }
        return results;
    }

    private async runReality(name: string, path: string, revision: string, testRelative: string): Promise<RealityResult> {
        const command = ['node', '--test', '--', testRelative];
        const environment = { nodeVersion: process.version, platform: process.platform, architecture: process.arch };
        const started = Date.now();
        let exitCode = 0;
        let stdout = '';
        let stderr = '';
        let testSha256: string | undefined;
        try {
            let file = path;
            for (const segment of testRelative.split('/')) {
                file = join(file, segment);
                if (lstatSync(file).isSymbolicLink()) {
                    throw new Error('Symbolic links are not allowed in the shared test path.');
                }
            }
            const info = lstatSync(file);
            if (!info.isFile() || info.size > 1024 * 1024 || !this.isWithin(path, realpathSync.native(file))) {
                throw new Error('Shared test must be a regular workspace file no larger than 1 MiB.');
            }
            testSha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
            const env = { ...process.env };
            delete env.NODE_OPTIONS;
            delete env.NODE_PATH;
            delete env.NODE_TEST_CONTEXT;
            // Electron's executable is not necessarily the user's Node runtime.
            const version = await execFileAsync('node', ['--version'], { cwd: path, env, windowsHide: true, timeout: 10000 });
            environment.nodeVersion = version.stdout.trim();
            const output = await execFileAsync('node', command.slice(1), {
                cwd: path, env, windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024
            });
            stdout = output.stdout;
            stderr = output.stderr;
            if (testSha256 !== createHash('sha256').update(readFileSync(file)).digest('hex')) {
                throw new Error('Shared test input changed during execution.');
            }
        } catch (error) {
            const execution = error as { code?: number | string; stdout?: string; stderr?: string; message?: string };
            exitCode = typeof execution.code === 'number' ? execution.code : 1;
            stdout = execution.stdout ?? stdout;
            stderr = execution.stderr || execution.message || 'Test execution failed.';
        }
        return { name, path, revision, command, environment, exitCode, durationMs: Date.now() - started, stdout, stderr, testSha256 };
    }

    async listRealities(workspacePath: string): Promise<RealityWorktree[]> {
        const root = this.workspaceRoot(workspacePath);
        const realitiesRoot = this.realitiesRoot(root, false);
        if (!realitiesRoot) {
            return [];
        }
        const output = await execFileAsync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: root, windowsHide: true });
        const paths = output.stdout.split('\0').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length));
        const realities: RealityWorktree[] = [];
        for (const worktreePath of paths) {
            // Git for Windows may report a long path while Node originally
            // received an 8.3 alias (RUNNER~1). Compare canonical filesystem
            // paths, not lexical spellings, and check containment afterwards.
            // NUL-separated porcelain preserves whitespace and Unicode paths.
            if (!isAbsolute(worktreePath) || !existsSync(worktreePath)) {
                continue;
            }
            const actualPath = realpathSync.native(worktreePath);
            if (this.isWithin(realitiesRoot, actualPath) && !realities.some(item => this.samePath(item.path, actualPath))) {
                realities.push({ name: basename(actualPath), path: actualPath });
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
        const selectedPath = this.canonicalRegisteredPath(realityPath);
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
        return normalize(realpathSync.native(resolve(workspacePath)));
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
            current = realpathSync.native(current);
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

    private canonicalRegisteredPath(path: string): string {
        if (typeof path !== 'string' || !isAbsolute(path)) {
            throw new Error('Select an absolute registered reality worktree path.');
        }
        return realpathSync.native(path);
    }

    private samePath(left: string, right: string): boolean {
        return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
    }

    private safeName(name: string): string {
        const trimmed = name.trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed) || trimmed.length > 64 || /[. ]$/.test(trimmed)
            || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(trimmed)) {
            throw new Error('Reality names must be short alphanumeric names.');
        }
        return trimmed;
    }

    private safeRelative(file: string): string {
        if (typeof file !== 'string' || file.startsWith('-') || file.startsWith('/') || file.includes('\\')
            || file.split('/').some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
            throw new Error('Test file must be workspace-relative.');
        }
        return file;
    }
}
