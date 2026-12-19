import { injectable } from '@theia/core/shared/inversify';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, normalize, resolve } from 'node:path';
import { DatabaseResult, DatabaseService } from '../common/database-service';

@injectable()
export class DatabaseServiceImpl implements DatabaseService {
    private readonly databases = new Map<string, DatabaseSync>();

    async openDatabase(databasePath: string): Promise<void> {
        const safePath = this.resolveDatabasePath(databasePath);
        if (!this.databases.has(safePath)) {
            mkdirSync(dirname(safePath), { recursive: true });
            this.databases.set(safePath, new DatabaseSync(safePath));
        }
    }

    async execute(databasePath: string, sql: string, allowMutation: boolean): Promise<DatabaseResult> {
        const safePath = this.resolveDatabasePath(databasePath);
        const alreadyOpen = this.databases.has(safePath);
        await this.openDatabase(safePath);
        const database = this.databases.get(safePath)!;
        try {
            const trimmed = sql.trim();
            if (!trimmed) {
                throw new Error('SQL cannot be empty.');
            }

            const requiresApproval = /^(?:SELECT|EXPLAIN|PRAGMA\s+table_info)\b/i.test(trimmed) === false;
            if (requiresApproval && !allowMutation) {
                throw new Error('SQL is not on the read-only allowlist. Confirm it and workspace edit permission.');
            }

            const statement = database.prepare(trimmed);
            const columns = statement.columns().map(column => column.name);
            if (columns.length > 0) {
                const objects = statement.all();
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
            if (!alreadyOpen) {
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
        return normalized;
    }
}
