import { WorkspaceSession } from './workspace-session';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';
import { DatabaseService } from '../common/database-service';

@injectable()
export class DatabaseWidget extends BaseWidget {
    static readonly ID = 'nexcode.database';
    private request = 0;
    private readonly database: DatabaseService;

    constructor(
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(DatabaseService) database: DatabaseService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(PermissionService) private readonly permissions: PermissionService
    ) {
        super();
        this.database = database;
        this.id = DatabaseWidget.ID;
        this.title.label = 'Database';
        this.title.caption = 'SQLite queries and result inspection';
        this.title.iconClass = 'codicon codicon-database';
        this.addClass('nexcode-database-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-database-content';
        const heading = document.createElement('h2');
        heading.textContent = 'SQLite Database Studio';

        const sql = document.createElement('textarea');
        sql.className = 'nexcode-database-sql';
        sql.rows = 8;
        sql.value = 'SELECT sqlite_version() AS sqlite_version;';
        sql.setAttribute('aria-label', 'SQL query');

        const run = document.createElement('button');
        run.className = 'theia-button nexcode-database-run';
        run.type = 'button';
        run.textContent = 'Run Query';

        const status = document.createElement('p');
        status.className = 'nexcode-database-status';
        status.setAttribute('role', 'status');
        const table = document.createElement('table');
        table.className = 'nexcode-database-table';

        const note = document.createElement('p');
        note.textContent = 'Before the first approved write, queries run against an empty in-memory database.';
        const schema = document.createElement('button');
        const explain = document.createElement('button');
        schema.textContent = 'Inspect schema';
        explain.textContent = 'Explain SELECT';
        schema.className = explain.className = 'theia-button';
        const browse = document.createElement('button');
        browse.className = 'theia-button';
        browse.textContent = 'Browse tables';
        browse.onclick = () => void this.executeSql("SELECT name FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name", status, table, true);
        this.toDispose.push(this.session.onDidSwitch(() => {
            this.request++;
            table.replaceChildren();
            status.textContent = '';
            sql.value = 'SELECT sqlite_version() AS sqlite_version;';
        }));
        schema.onclick = () => void this.executeSql("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name", status, table);
        explain.onclick = () => {
            if (!/^select\b/i.test(sql.value.trim())) { status.textContent = 'Enter a SELECT query first.'; return; }
            void this.executeSql('EXPLAIN QUERY PLAN ' + sql.value, status, table);
        };
        content.append(heading, note, sql, run, browse, schema, explain, status, table);
        this.toDispose.push(this.permissions.onDidChange(() => {
            if (this.permissions.get('workspace-read') === 'deny') {
                this.request++;
                table.replaceChildren();
                status.textContent = 'Workspace read denied.';
            }
        }));
        this.node.append(content);
        this.addEventListener(run, 'click', () => void this.session.track('SQLite query', () => this.executeSql(sql.value, status, table)));
    }

    private async executeSql(sql: string, status: HTMLElement, table: HTMLTableElement, browse = false): Promise<void> {
        const request = ++this.request;
        table.replaceChildren();
        status.textContent = 'Executing query...';
        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            if (this.isDisposed || roots.length !== 1) {
                status.textContent = 'Open one workspace folder to use SQLite.';
                return;
            }
            if (request !== this.request) return;
            if (this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace read denied.');
            if (this.permissions.get('workspace-read') === 'ask' && !window.confirm('Read the workspace SQLite database?')) {
                status.textContent = 'Read cancelled.';
                return;
            }
            const databasePath = roots[0].resource.resolve('.nexcode/nexcode.sqlite').path.fsPath();

            const requiresApproval = !/^(?:SELECT|EXPLAIN|PRAGMA\s+table_info)\b/i.test(sql.trim());
            let allowMutation = false;
            if (requiresApproval) {
                if (this.permissions.get('workspace-edit') === 'deny') {
                    throw new Error('Database mutations are denied by the Permission Dashboard.');
                }
                allowMutation = window.confirm(`This SQL is not on the read-only allowlist. Run it against the NEXCODE SQLite database?\n\n${sql}`);
                if (!allowMutation) {
                    status.textContent = 'Mutation cancelled.';
                    return;
                }
            }

            const result = await this.database.execute(databasePath, sql, allowMutation);
            if (this.isDisposed || request !== this.request) return;
            if (result.columns.length > 0) {
                const head = document.createElement('thead');
                const headRow = document.createElement('tr');
                for (const column of result.columns) {
                    const th = document.createElement('th');
                    th.textContent = column;
                    headRow.append(th);
                }
                if (browse) {
                    const actions = document.createElement('th');
                    actions.textContent = 'Inspect';
                    headRow.append(actions);
                }
                head.append(headRow);
                table.append(head);
                const body = document.createElement('tbody');
                for (const row of result.rows) {
                    const tr = document.createElement('tr');
                    for (const value of row) {
                        const td = document.createElement('td');
                        td.textContent = value === null || value === undefined ? 'NULL' : String(value);
                        tr.append(td);
                    }
                    if (browse && typeof row[0] === 'string') {
                        const cell = document.createElement('td');
                        const name = '"' + row[0].replace(/"/g, '""') + '"';
                        for (const [label, statement] of [
                            ['First 100 rows', 'SELECT * FROM ' + name + ' LIMIT 100'],
                            ['Columns', 'PRAGMA table_info(' + name + ')'],
                            ['Count', 'SELECT COUNT(*) AS total FROM ' + name]
                        ]) {
                            const button = document.createElement('button');
                            button.className = 'theia-button';
                            button.textContent = label;
                            button.onclick = () => void this.executeSql(statement, status, table);
                            cell.append(button);
                        }
                        tr.append(cell);
                    }
                    body.append(tr);
                }
                table.append(body);
                status.textContent = `${result.rows.length} row${result.rows.length === 1 ? '' : 's'} returned`;
            } else {
                status.textContent = `Command completed • ${result.changes} change${result.changes === 1 ? '' : 's'}`;
            }
        } catch (error) {
            if (this.isDisposed || request !== this.request) return;
            status.textContent = `Database error: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}
