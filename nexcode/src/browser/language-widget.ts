import { EditorCheck } from './editor-check';
import { ProblemContribution } from '@theia/markers/lib/browser/problem/problem-contribution';
import { LanguageIcons } from './language-icons';
import { CommandRegistry } from '@theia/core/lib/common';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget, open, OpenerService } from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { LanguageLocation, LanguageAnalysis, MAX_LANGUAGE_BYTES, MAX_LANGUAGE_FILES, safeSourcePath, SourceSnapshot } from '../common/language-analysis';
import { initialLanguageSupport } from './language-support';

@injectable()
export class LanguageWidget extends BaseWidget {
    static readonly ID = 'nexcode.language';

    constructor(
        @inject(CommandRegistry) commands: CommandRegistry,
        @inject(LanguageIcons) icons: LanguageIcons,
        @inject(EditorCheck) checks: EditorCheck,
        @inject(ProblemContribution) problems: ProblemContribution,
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(FileService) private readonly fileService: FileService,
        @inject(OpenerService) private readonly opener: OpenerService,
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
        note.textContent = 'Monaco offers built-in editing capabilities. The Debug view requires a compatible adapter. External language servers are not bundled. The snapshot analyzer below uses the TypeScript compiler without executing project code.';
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
        const filter = document.createElement('input');
        filter.type = 'search';
        filter.placeholder = 'Filter by symbol, file or error';
        filter.setAttribute('aria-label', 'Filter code locations');
        const links = document.createElement('div');
        links.className = 'nx-code-locations';
        let version = 0;
        const reset = (): void => {
            version++;
            links.replaceChildren();
            filter.oninput = null;
            output.textContent = '';
        };
        paths.oninput = cursor.oninput = reset;
        this.toDispose.push(this.workspace.onWorkspaceChanged(reset));
        run.onclick = async () => {
            reset();
            const request = version;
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
                if (request !== version || this.isDisposed) return;
                const rows: { title: string; point: LanguageLocation }[] = [
                    ...result.diagnostics.map(point => ({ title: 'TS' + point.code + ' ' + point.message, point })),
                    ...result.definitions.map(point => ({ title: 'Definition', point })),
                    ...result.references.map(point => ({ title: 'Reference', point })),
                    ...result.symbols.map(point => ({ title: point.kind + ' ' + point.name, point }))
                ];
                const render = (): void => {
                    links.replaceChildren();
                    const query = filter.value.toLowerCase().trim();
                    for (const { title, point } of rows) {
                        const text = title + ' — ' + point.path + ':' + point.line + ':' + point.column;
                        if (!text.toLowerCase().includes(query)) continue;
                        const button = document.createElement('button');
                        button.type = 'button';
                        button.textContent = text;
                        button.onclick = async () => {
                            try {
                                const file = files.find(item => item.path === point.path);
                                if (!file || request !== version) return;
                                let uri = roots[0].resource;
                                for (const part of file.path.split('/')) {
                                    uri = uri.resolve(part);
                                    const stat = await this.fileService.resolve(uri);
                                    if (stat.isSymbolicLink) throw new Error('Linked source blocked.');
                                }
                                if ((await this.fileService.read(uri)).value !== file.text) {
                                    throw new Error('Source changed. Analyze saved sources again.');
                                }
                                if (request !== version || this.isDisposed) return;
                                await open(this.opener, uri.withFragment('L' + point.line + ',' + point.column));
                            } catch (e) { if (request === version) output.textContent = String(e); }
                        };
                        links.append(button);
                    }
                    if (!links.childElementCount) links.textContent = 'No matching code locations.';
                };
                filter.oninput = render;
                render();
                output.textContent = [
                    result.diagnostics.length + ' diagnostics' + (result.truncated ? ' (truncated)' : ''),
                    ...result.diagnostics.map(item => item.path + ':' + item.line + ':' + item.column + ' TS' + item.code + ' ' + item.message),
                    ...(result.hover ? ['Hover: ' + result.hover] : []),
                    ...result.definitions.map(item => 'Definition: ' + item.path + ':' + item.line + ':' + item.column),
                    ...(result.completions.length ? ['Completions: ' + result.completions.join(', ')] : [])
                ].join('\n');
            } catch (error) { if (request === version) output.textContent = error instanceof Error ? error.message : String(error); }
            finally { run.disabled = false; }
        };
        analyzer.append(label, instructions, paths, cursor, run, output, filter, links);
        const check = document.createElement('button');
        check.textContent = 'Check open JS/TS editors in Problems';
        check.onclick = () => { void commands.executeCommand('nexcode.checkOpenEditors'); };
        const livePanel = document.createElement('section');
        livePanel.className = 'nx-live-checks';
        const liveLabel = document.createElement('label');
        const live = document.createElement('input');
        live.type = 'checkbox';
        live.onchange = () => checks.setLive(live.checked);
        liveLabel.append(live, ' Live JS/TS diagnostics');
        const hint = document.createElement('small');
        hint.textContent = 'Index up to 1,024 JS/TS sources (12 MiB) per active folder, including unsaved edits. Enables suggestions, F12, F2, formatting and import commands. Checks after 650 ms. Dependencies and generated folders are excluded. Switching folders turns checks off.';
        const actions = document.createElement('div');
        const show = document.createElement('button');
        show.textContent = 'Show Problems';
        show.className = check.className = 'theia-button';
        const summary = document.createElement('div');
        summary.setAttribute('role', 'status');
        summary.setAttribute('aria-label', 'Open editor diagnostics');
        show.onclick = () => {
            void problems.openView({ activate: true }).catch(error => { summary.textContent = String(error); });
        };
        actions.append(check, show);
        const issues = document.createElement('div');
        issues.className = 'nx-code-locations nx-live-locations';
        const refresh = (): void => {
            live.checked = checks.live;
            summary.textContent = checks.status;
            issues.replaceChildren();
            checks.diagnostics.forEach((point, index) => {
                const link = document.createElement('button');
                link.type = 'button';
                link.textContent = point.path + ':' + point.line + ':' + point.column + ' TS' + point.code + ' ' + point.message;
                link.onclick = () => { void checks.navigate(index); };
                issues.append(link);
            });
        };
        this.toDispose.push(checks.onChange(refresh));
        refresh();
        livePanel.append(liveLabel, hint, actions, summary, issues);
        content.append(heading, note, icons.controls(), livePanel, analyzer, table);
        this.node.append(content);
    }
}
