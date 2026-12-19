export const databaseServicePath = '/services/nexcode/database';
export const DatabaseService = Symbol('DatabaseService');

export interface DatabaseResult {
    columns: string[];
    rows: unknown[][];
    changes: number;
}

export interface DatabaseService {
    openDatabase(databasePath: string): Promise<void>;
    execute(databasePath: string, sql: string, allowMutation: boolean): Promise<DatabaseResult>;
    closeDatabase(databasePath: string): Promise<void>;
}
