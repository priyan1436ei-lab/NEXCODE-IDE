import { injectable } from '@theia/core/shared/inversify';
import { copyFile, lstat, mkdir, readdir, realpath, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { CheckpointService, WorkspaceCheckpoint } from '../common/checkpoint-service';

const EXCLUDED = new Set(['.nexcode', '.git', 'node_modules']);
const MAX_FILES = 20000;
const MAX_BYTES = 512 * 1024 * 1024;
type Entry = { parts: string[]; directory: boolean };
function missing(error: unknown): boolean {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

@injectable()
export class CheckpointServiceImpl implements CheckpointService {
    async createCheckpoint(workspacePath: string, id: string): Promise<WorkspaceCheckpoint> {
        const root = await this.resolveWorkspace(workspacePath);
        const safeId = this.safeId(id);
        const base = await this.checkpointRoot(root, true);
        const checkpointDir = join(base!, safeId);
        // Never modify a previous snapshot, including on interrupted creation.
        const entries = await this.collect(root, true);
        const temporary = join(base!, '.partial-' + randomUUID());
        if (await this.info(checkpointDir)) {
            throw new Error('Checkpoint ID already exists.');
        }
        await mkdir(temporary);
        try {
            await this.copyEntries(root, temporary, entries);
            // A Windows file watcher can briefly hold a new directory open.
            // Retry only publication and revalidate the paths on each attempt.
            for (let attempt = 0; ; attempt++) {
                if (attempt) {
                    await this.checkpointRoot(root, false);
                    await this.assertDirectory(temporary);
                }
                if (await this.info(checkpointDir)) {
                    throw new Error('Checkpoint ID already exists.');
                }
                try {
                    await rename(temporary, checkpointDir);
                    break;
                } catch (error) {
                    if (process.platform !== 'win32' || attempt >= 5 || !(error instanceof Error)
                        || !('code' in error) || !['EPERM', 'EBUSY'].includes(String(error.code))) throw error;
                    await new Promise(resolve => setTimeout(resolve, 40 * 2 ** attempt));
                }
            }
        } finally {
            await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
        }
        return { id: safeId, path: checkpointDir, createdAt: this.creationTime(await lstat(checkpointDir)) };
    }

    async restoreCheckpoint(workspacePath: string, id: string): Promise<void> {
        const root = await this.resolveWorkspace(workspacePath);
        const base = await this.checkpointRoot(root, false);
        if (!base) {
            throw new Error('Checkpoint directory does not exist.');
        }
        const source = join(base, this.safeId(id));
        await this.assertDirectory(source);
        const entries = await this.collect(source, false);
        // Validate all destination paths before changing even the first file.
        for (const entry of entries) {
            const target = join(root, ...entry.parts);
            const info = await this.info(target);
            if (info && (info.isSymbolicLink() || (entry.directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1))) {
                throw new Error('Unsafe checkpoint restore destination: ' + entry.parts.join('/'));
            }
        }
        await this.copyEntries(source, root, entries);
    }

    async listCheckpoints(workspacePath: string): Promise<WorkspaceCheckpoint[]> {
        const root = await this.resolveWorkspace(workspacePath);
        const base = await this.checkpointRoot(root, false);
        if (!base) {
            return [];
        }
        const results: WorkspaceCheckpoint[] = [];
        for (const entry of await readdir(base, { withFileTypes: true })) {
            if (!entry.isDirectory() || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(entry.name)) {
                continue;
            }
            const path = join(base, entry.name);
            const info = await lstat(path);
            if (info.isDirectory() && !info.isSymbolicLink()) {
                results.push({ id: entry.name, path, createdAt: this.creationTime(info) });
            }
        }
        // Manual and agent snapshots use different prefixes. Filesystems with coarse
        // clocks may report identical birth times, so use the generated suffix on ties.
        const stamp = (id: string) => Number(/^(?:agent|checkpoint|recovery)-(\d{1,15})$/.exec(id)?.[1] ?? 0);
        return results.sort((a, b) => a.createdAt.localeCompare(b.createdAt)
            || stamp(a.id) - stamp(b.id) || a.id.localeCompare(b.id));
    }

    private creationTime(info: { birthtimeMs: number; mtimeMs: number }): string {
        return new Date(info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs).toISOString();
    }

    private async collect(root: string, skipLinks: boolean): Promise<Entry[]> {
        const entries: Entry[] = [];
        let bytes = 0;
        const walk = async (parts: string[]): Promise<void> => {
            for (const child of await readdir(join(root, ...parts), { withFileTypes: true })) {
                if (EXCLUDED.has(child.name.toLowerCase())) {
                    if (!skipLinks) {
                        throw new Error('Protected metadata found in checkpoint.');
                    }
                    continue;
                }
                const next = [...parts, child.name];
                const info = await lstat(join(root, ...next));
                if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink > 1)) {
                    if (skipLinks) {
                        continue;
                    }
                    throw new Error('Unsafe symbolic link or special file in checkpoint: ' + next.join('/'));
                }
                entries.push({ parts: next, directory: info.isDirectory() });
                bytes += info.isFile() ? info.size : 0;
                if (entries.length > MAX_FILES || bytes > MAX_BYTES) {
                    throw new Error('Checkpoint exceeds the 20,000 entry or 512 MiB limit.');
                }
                if (info.isDirectory()) {
                    await walk(next);
                }
            }
        };
        await walk([]);
        return entries;
    }

    private async copyEntries(source: string, destination: string, entries: Entry[]): Promise<void> {
        for (const entry of entries) {
            const from = join(source, ...entry.parts);
            const to = join(destination, ...entry.parts);
            await this.assertDirectory(join(destination, ...entry.parts.slice(0, -1)));
            const info = await lstat(from);
            if (info.isSymbolicLink() || (entry.directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1)) {
                throw new Error('Checkpoint source changed during copy.');
            }
            const existing = await this.info(to);
            if (existing && (existing.isSymbolicLink() || (entry.directory ? !existing.isDirectory() : !existing.isFile() || existing.nlink > 1))) {
                throw new Error('Unsafe checkpoint copy destination.');
            }
            if (entry.directory) {
                if (!existing) {
                    await mkdir(to);
                }
            } else {
                const temp = join(destination, ...entry.parts.slice(0, -1), '.nexcode-restore-' + randomUUID());
                try {
                    await copyFile(from, temp);
                    await rename(temp, to);
                } finally {
                    await rm(temp, { force: true });
                }
            }
        }
    }

    private async info(path: string) {
        try {
            return await lstat(path);
        } catch (error) {
            if (missing(error)) {
                return undefined;
            }
            throw error;
        }
    }

    private async assertDirectory(path: string): Promise<void> {
        const info = await lstat(path);
        if (!info.isDirectory() || info.isSymbolicLink()) {
            throw new Error('Checkpoint path must be a real directory.');
        }
    }

    private async checkpointRoot(root: string, create: boolean): Promise<string | undefined> {
        let path = root;
        for (const segment of ['.nexcode', 'checkpoints']) {
            path = join(path, segment);
            if (!(await this.info(path))) {
                if (!create) {
                    return undefined;
                }
                await mkdir(path);
            }
            await this.assertDirectory(path);
        }
        return path;
    }

    private async resolveWorkspace(workspacePath: string): Promise<string> {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        const root = await realpath(resolve(workspacePath));
        await this.assertDirectory(root);
        return root;
    }

    private safeId(id: string): string {
        const safe = id.trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(safe) || /[. ]$/.test(safe)
            || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) {
            throw new Error('Checkpoint ID must be a short alphanumeric identifier.');
        }
        return safe;
    }
}
