import { injectable } from '@theia/core/shared/inversify';
import { DatabaseSync, constants } from 'node:sqlite';
import { existsSync, mkdirSync, lstatSync } from 'node:fs';
import { dirname, isAbsolute, normalize, parse, resolve, sep } from 'node:path';
import { DatabaseResult, DatabaseService } from '../common/database-service';

@injectable()
export class DatabaseServiceImpl implements DatabaseService {
    private readonly databases = new Map<string, DatabaseSync>();

    async openDatabase(databasePath: string): Promise<void> {
        const safePath = this.resolveDatabasePath(databasePath);
        if (!this.databases.has(safePath)) {
            mkdirSync(dirname(safePath), { recursive: true });
            this.databases.set(safePath, new DatabaseSync(safePath, { allowExtension: false, defensive: true, timeout: 5000 }));
        }
    }

    async execute(databasePath: string, sql: string, allowMutation: boolean): Promise<DatabaseResult> {
        const safePath = this.resolveDatabasePath(databasePath);
        if (typeof sql !== 'string' || sql.length > 65536) {
            throw new Error('SQL must be a string no longer than 64 KiB.');
        }
        const trimmed = sql.trim();
        if (!trimmed) {
            throw new Error('SQL cannot be empty.');
        }
        const requiresApproval = /^(?:SELECT|EXPLAIN|PRAGMA\s+table_info)\b/i.test(trimmed) === false;
        if (requiresApproval && !allowMutation) {
            throw new Error('SQL is not on the read-only allowlist. Confirm it and workspace edit permission.');
        }
        // Never create a directory or borrow a writable handle for a read.
        // Scalar queries (e.g. sqlite_version) also work before the first write.
        const alreadyOpen = this.databases.has(safePath);
        if (allowMutation) await this.openDatabase(safePath);
        const database = allowMutation ? this.databases.get(safePath)!
            : new DatabaseSync(existsSync(safePath) ? safePath : ':memory:', {
                readOnly: true, allowExtension: false, defensive: true, timeout: 5000
            });
        try {
            // This policy is enforced by SQLite during statement compilation,
            // not just by the leading SQL keyword in the renderer.
            database.setAuthorizer((action, argument) => {
                if (action === constants.SQLITE_ATTACH || action === constants.SQLITE_DETACH
                    || action === constants.SQLITE_CREATE_VTABLE || action === constants.SQLITE_DROP_VTABLE) {
                    return constants.SQLITE_DENY;
                }
                if (action === constants.SQLITE_PRAGMA) {
                    return argument?.toLowerCase() === 'table_info' ? constants.SQLITE_OK : constants.SQLITE_DENY;
                }
                if (!allowMutation && ![constants.SQLITE_SELECT, constants.SQLITE_READ,
                    constants.SQLITE_FUNCTION, constants.SQLITE_RECURSIVE].includes(action)) {
                    return constants.SQLITE_DENY;
                }
                return constants.SQLITE_OK;
            });
            const statement = database.prepare(trimmed);
            const columns = statement.columns().map(column => column.name);
            if (columns.length > 0) {
                const objects: Record<string, unknown>[] = [];
                const iterator = statement.iterate() as unknown as { next(): IteratorResult<Record<string, unknown>>; return?(): unknown };
                for (let next = iterator.next(); !next.done; next = iterator.next()) {
                    const object = next.value;
                    if (objects.length >= 1000) {
                        iterator.return?.();
                        throw new Error('Query exceeds the 1,000 row result limit. Add a LIMIT clause.');
                    }
                    objects.push(object);
                }
                const rows = objects.map(object => columns.map(column => {
                    const value = (object as Record<string, unknown>)[column];
                    return typeof value === 'bigint' ? value.toString() : value;
                }));
                return { columns, rows, changes: 0 };
            }

            const result = statement.run();
            const changes = typeof result.changes === 'bigint' ? Number(result.changes) : result.changes;
            return { columns: [], rows: [], changes };
        } finally {
            database.setAuthorizer(null);
            if (!allowMutation) {
                database.close();
            } else if (!alreadyOpen) {
                await this.closeDatabase(safePath);
            }
        }
    }

    async closeDatabase(databasePath: string): Promise<void> {
        const safePath = this.resolveDatabasePath(databasePath);
        const database = this.databases.get(safePath);
        if (database) {
            database.close();
            this.databases.delete(safePath);
        }
    }

    private resolveDatabasePath(databasePath: string): string {
        if (!isAbsolute(databasePath)) {
            throw new Error('Database path must be absolute.');
        }
        const normalized = normalize(resolve(databasePath));
        if (!normalized.toLowerCase().endsWith('.sqlite')) {
            throw new Error('Database path must use the .sqlite extension.');
        }
        // Refuse existing symlink/junction components and multiply linked DB files.
        const root = parse(normalized).root;
        let current = root;
        for (const segment of normalized.slice(root.length).split(sep).filter(Boolean)) {
            current = resolve(current, segment);
            try {
                const info = lstatSync(current);
                if (info.isSymbolicLink() || (current === normalized && (!info.isFile() || info.nlink > 1))) {
                    throw new Error('Database path must not contain symbolic links or hard-linked database files.');
                }
            } catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
                    throw error;
                }
            }
        }
        return normalized;
    }
}
