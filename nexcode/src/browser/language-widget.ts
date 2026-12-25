import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { LanguageAnalysis, MAX_LANGUAGE_BYTES, MAX_LANGUAGE_FILES, safeSourcePath, SourceSnapshot } from '../common/language-analysis';
import { initialLanguageSupport } from './language-support';

@injectable()
export class LanguageWidget extends BaseWidget {
    static readonly ID = 'nexcode.language';

    constructor(
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(FileService) private readonly fileService: FileService,
        @inject(LanguageAnalysis) private readonly analysis: LanguageAnalysis
    ) {
        super();
        this.id = LanguageWidget.ID;
        this.title.label = 'Languages';
        this.title.caption = 'Initial language intelligence support matrix';
        this.title.iconClass = 'codicon codicon-symbol-namespace';
        this.addClass('nexcode-language-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-language-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Language Intelligence';
        const note = document.createElement('p');
        note.textContent = 'Monaco offers built-in editing capabilities. External LSP and DAP integration remain planned. The snapshot analyzer below uses the TypeScript compiler without executing project code.';
        const table = document.createElement('table');
        table.className = 'nexcode-language-table';
        const head = document.createElement('thead');
        head.innerHTML = '<tr><th>Language</th><th>LSP</th><th>DAP</th><th>Completion</th><th>Formatting</th></tr>';
        table.append(head);
        const body = document.createElement('tbody');
        for (const entry of initialLanguageSupport) {
            const row = document.createElement('tr');
            for (const value of [
                entry.language,
                entry.lsp,
                entry.dap,
                entry.completion,
                entry.formatting
            ]) {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.append(cell);
            }
            body.append(row);
        }
        table.append(body);
        const analyzer = document.createElement('section');
        const label = document.createElement('h3');
        label.textContent = 'TypeScript / JavaScript snapshot analysis';
        const instructions = document.createElement('p');
        instructions.textContent = 'Enter saved workspace-relative source paths, one per line (first is the entry). Single-folder workspaces only. Optional cursor offset is zero-based UTF-16. Project configuration and dependencies are not loaded.';
        const paths = document.createElement('textarea');
        paths.setAttribute('aria-label', 'Source paths');
        paths.placeholder = 'src/index.ts\nsrc/model.ts';
        paths.rows = 4;
        const cursor = document.createElement('input');
        cursor.type = 'number';
        cursor.min = '0';
        cursor.placeholder = 'Optional cursor offset';
        cursor.setAttribute('aria-label', 'Cursor offset');
        const run = document.createElement('button');
        run.className = 'theia-button';
        run.textContent = 'Analyze saved sources';
        const output = document.createElement('pre');
        output.setAttribute('role', 'status');
        run.onclick = async () => {
            run.disabled = true;
            output.textContent = 'Analyzing…';
            try {
                const roots = await this.workspace.roots;
                if (roots.length !== 1 || roots[0].isSymbolicLink) { throw new Error('Open one non-symbolic workspace folder.'); }
                const names = paths.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
                if (!names.length || names.length > MAX_LANGUAGE_FILES || names.some(name => !safeSourcePath(name))) {
                    throw new Error('Enter 1–64 valid source paths.');
                }
                const files: SourceSnapshot[] = [];
                let bytes = 0;
                for (const name of names) {
                    let uri = roots[0].resource;
                    const parts = name.split('/');
                    for (let i = 0; i < parts.length; i++) {
                        uri = uri.resolve(parts[i]);
                        const stat = await this.fileService.resolve(uri);
                        if (stat.isSymbolicLink || (i < parts.length - 1 ? !stat.isDirectory : !stat.isFile)) {
                            throw new Error('Unsafe or missing source: ' + name);
                        }
                        if (i === parts.length - 1 && (stat.size === undefined || stat.size > MAX_LANGUAGE_BYTES - bytes)) {
                            throw new Error('Source snapshot exceeds 1 MiB.');
                        }
                    }
                    const text = (await this.fileService.read(uri)).value;
                    bytes += new TextEncoder().encode(text).length;
                    if (bytes > MAX_LANGUAGE_BYTES) { throw new Error('Source snapshot exceeds 1 MiB.'); }
                    files.push({ path: name, text });
                }
                const result = await this.analysis.analyze({ files, entry: names[0],
                    offset: cursor.value === '' ? undefined : Number(cursor.value) });
                output.textContent = [
                    result.diagnostics.length + ' diagnostics' + (result.truncated ? ' (truncated)' : ''),
                    ...result.diagnostics.map(item => item.path + ':' + item.line + ':' + item.column + ' TS' + item.code + ' ' + item.message),
                    ...(result.hover ? ['Hover: ' + result.hover] : []),
                    ...result.definitions.map(item => 'Definition: ' + item.path + ':' + item.line + ':' + item.column),
                    ...(result.completions.length ? ['Completions: ' + result.completions.join(', ')] : [])
                ].join('\n');
            } catch (error) { output.textContent = error instanceof Error ? error.message : String(error); }
            finally { run.disabled = false; }
        };
        analyzer.append(label, instructions, paths, cursor, run, output);
        content.append(heading, note, analyzer, table);
        this.node.append(content);
    }
}
