import { injectable } from '@theia/core/shared/inversify';
import { cp, mkdir, readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, resolve } from 'node:path';
import { CheckpointService, WorkspaceCheckpoint } from '../common/checkpoint-service';

@injectable()
export class CheckpointServiceImpl implements CheckpointService {
    async createCheckpoint(workspacePath: string, id: string): Promise<WorkspaceCheckpoint> {
        const root = this.resolveWorkspace(workspacePath);
        const safeId = this.safeId(id);
        const checkpointDir = join(root, '.nexcode', 'checkpoints', safeId);
        await mkdir(checkpointDir, { recursive: true });
        for (const entry of await readdir(root, { withFileTypes: true })) {
            if (entry.name === '.nexcode' || entry.name === '.git') {
                continue;
            }
            if (entry.isSymbolicLink()) {
                continue;
            }
            await cp(join(root, entry.name), join(checkpointDir, entry.name), {
                recursive: true,
                force: true
            });
        }
        const stats = await stat(checkpointDir);
        return {
            id: safeId,
            path: checkpointDir,
            createdAt: new Date(stats.mtimeMs).toISOString()
        };
    }

    async restoreCheckpoint(workspacePath: string, id: string): Promise<void> {
        const root = this.resolveWorkspace(workspacePath);
        const safeId = this.safeId(id);
        const checkpointDir = join(root, '.nexcode', 'checkpoints', safeId);
        await stat(checkpointDir);
        for (const entry of await readdir(checkpointDir, { withFileTypes: true })) {
            if (entry.isSymbolicLink()) {
                continue;
            }
            await cp(join(checkpointDir, entry.name), join(root, entry.name), {
                recursive: true,
                force: true
            });
        }
    }

    async listCheckpoints(workspacePath: string): Promise<WorkspaceCheckpoint[]> {
        const root = this.resolveWorkspace(workspacePath);
        const checkpointsDir = join(root, '.nexcode', 'checkpoints');
        let entries: string[] = [];
        try {
            entries = await readdir(checkpointsDir);
        } catch {
            return [];
        }
        const checkpoints: WorkspaceCheckpoint[] = [];
        for (const id of entries.sort()) {
            try {
                const checkpointPath = join(checkpointsDir, id);
                const stats = await stat(checkpointPath);
                if (stats.isDirectory()) {
                    checkpoints.push({
                        id,
                        path: checkpointPath,
                        createdAt: new Date(stats.mtimeMs).toISOString()
                    });
                }
            } catch {
                continue;
            }
        }
        return checkpoints;
    }

    private resolveWorkspace(workspacePath: string): string {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        return normalize(resolve(workspacePath));
    }

    private safeId(id: string): string {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id.trim())) {
            throw new Error('Checkpoint ID must be a short alphanumeric identifier.');
        }
        return id.trim();
    }
}
