import { injectable } from '@theia/core/shared/inversify';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { AuditAction, AuditOutcome, SecurityAuditEvent, SecurityAuditReader } from '../common/security-audit';

const MAX_BYTES = 256 * 1024;
const ACTIONS = ['agent-edit', 'secret-scan'];
const OUTCOMES = ['started', 'succeeded', 'rejected', 'failed'];

// This is a bounded per-user history, not a tamper-proof forensic log.
// Only server-defined enums, IDs and timestamps are recorded.
@injectable()
export class SecurityAuditTrail implements SecurityAuditReader {
    private directory = join(homedir(), '.nexcode-audit');
    private queue: Promise<unknown> = Promise.resolve();

    static forTest(directory: string): SecurityAuditTrail {
        const trail = new SecurityAuditTrail();
        trail.directory = directory;
        return trail;
    }

    operationId(): string { return randomUUID(); }

    private serial<T>(fn: () => Promise<T>): Promise<T> {
        const next = this.queue.then(fn);
        this.queue = next.catch(() => undefined);
        return next;
    }

    private async ensureDirectory(): Promise<void> {
        await mkdir(this.directory, { mode: 0o700, recursive: true });
        const info = await lstat(this.directory);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe audit storage directory.');
    }

    private async fileSize(path: string): Promise<number> {
        try {
            const info = await lstat(path);
            if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('Unsafe audit storage file.');
            return info.size;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
            throw error;
        }
    }

    record(operationId: string, action: AuditAction, outcome: AuditOutcome): Promise<void> {
        if (!/^[a-f0-9-]{36}$/.test(operationId) || !ACTIONS.includes(action) || !OUTCOMES.includes(outcome)) {
            return Promise.reject(new Error('Invalid security audit event.'));
        }
        return this.serial(async () => {
            await this.ensureDirectory();
            const current = join(this.directory, 'events.jsonl');
            const previous = join(this.directory, 'previous.jsonl');
            const event = JSON.stringify({ timestamp: new Date().toISOString(), operationId, action, outcome }) + '\n';
            if (await this.fileSize(current) + Buffer.byteLength(event) > MAX_BYTES) {
                await this.fileSize(previous);
                await rm(previous, { force: true });
                await rename(current, previous);
            }
            const handle = await open(current, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
            try {
                const info = await handle.stat();
                if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe audit storage file.');
                await handle.writeFile(event, 'utf8');
                await handle.sync();
            } finally { await handle.close(); }
        });
    }

    async recent(): Promise<SecurityAuditEvent[]> {
        return this.serial(async () => {
            await this.ensureDirectory();
            const all: SecurityAuditEvent[] = [];
            for (const name of ['previous.jsonl', 'events.jsonl']) {
                const path = join(this.directory, name);
                const size = await this.fileSize(path);
                if (size === 0) continue;
                if (size > MAX_BYTES) throw new Error('Audit history exceeds storage limit.');
                const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
                try {
                    if ((await handle.stat()).size > MAX_BYTES) throw new Error('Audit history exceeds storage limit.');
                    const buffer = Buffer.alloc(size);
                    const { bytesRead } = await handle.read(buffer, 0, size, 0);
                    for (const line of buffer.subarray(0, bytesRead).toString('utf8').split('\n')) {
                        if (!line) continue;
                        try {
                            const event = JSON.parse(line);
                            if (typeof event.timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(event.timestamp)
                                && typeof event.operationId === 'string' && /^[a-f0-9-]{36}$/.test(event.operationId)
                                && ACTIONS.includes(event.action) && OUTCOMES.includes(event.outcome)) {
                                all.push({timestamp:event.timestamp, operationId:event.operationId, action:event.action, outcome:event.outcome});
                            }
                        } catch { /* skip interrupted or malformed entries */ }
                    }
                } finally { await handle.close(); }
            }
            return all.slice(-200).reverse();
        });
    }
}
