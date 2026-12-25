import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService, DisposableCollection } from '@theia/core/lib/common';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { ProblemManager } from '@theia/markers/lib/browser/problem/problem-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { LanguageAnalysis, safeSourcePath, MAX_LANGUAGE_BYTES, MAX_LANGUAGE_FILES } from '../common/language-analysis';
import { PermissionService } from './permission-service';

function missingText(): never {
    throw new Error('An open editor does not support text snapshots.');
}

@injectable()
export class EditorCheck implements CommandContribution {
    private clearPrevious?: () => void;
    private sequence = 0;
    constructor(
        @inject(EditorManager) private readonly editors: EditorManager,
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(ProblemManager) private readonly problems: ProblemManager,
        @inject(LanguageAnalysis) private readonly analysis: LanguageAnalysis,
        @inject(MessageService) private readonly messages: MessageService,
        @inject(PermissionService) private readonly permissions: PermissionService
    ) {}
    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.checkOpenEditors', label: 'NEXCODE: Check Open JS/TS Editors' }, {
            execute: () => this.check().catch(error => this.messages.error(String(error)))
        });
    }
    private async check(): Promise<void> {
        const permission = this.permissions.get('workspace-read');
        if (permission === 'deny' || (permission === 'ask' && !window.confirm('Analyze open JS/TS buffers locally, including unsaved text?'))) return;
        const roots = await this.workspace.roots;
        if (roots.length !== 1) throw new Error('Open a single project folder to check its editors.');
        const sources = new Map<string, typeof this.editors.all[number]>();
        for (const widget of this.editors.all) {
            const path = roots[0].resource.relative(widget.editor.uri)?.toString();
            if (path && safeSourcePath(path)) sources.set(path, widget);
        }
        if (!sources.size || sources.size > MAX_LANGUAGE_FILES) throw new Error('Open 1–64 JavaScript or TypeScript files in this folder.');
        const files = Array.from(sources, ([path, view]) => ({ path, text: (view.editor.document as { getText?: () => string }).getText?.() ?? missingText() }));
        if (files.reduce((sum, file) => sum + new TextEncoder().encode(file.text).length, 0) > MAX_LANGUAGE_BYTES) {
            throw new Error('Open source buffers exceed 1 MiB.');
        }
        this.clearPrevious?.();
        const subscriptions = new DisposableCollection();
        const token = ++this.sequence;
        const owner = 'nexcode.open-editors';
        const clear = (): void => {
            if (token !== this.sequence) return;
            this.sequence++;
            this.clearPrevious = undefined;
            subscriptions.dispose();
            for (const view of sources.values()) this.problems.setMarkers(view.editor.uri, owner, []);
        };
        this.clearPrevious = clear;
        subscriptions.push(this.workspace.onWorkspaceChanged(clear));
        for (const view of sources.values()) {
            subscriptions.push(view.editor.onDocumentContentChanged(clear));
            view.disposed.connect(clear);
            subscriptions.push({ dispose: () => { view.disposed.disconnect(clear); } });
        }
        const result = await this.analysis.analyze({ files, entry: files[0].path }).catch(error => { clear(); throw error; });
        if (token !== this.sequence) return;
        for (const [path, view] of sources) {
            this.problems.setMarkers(view.editor.uri, owner, result.diagnostics.filter(d => d.path === path).map(d => {
                const start = { line: d.line - 1, character: d.column - 1 };
                const end = view.editor.document.toValidPosition({ ...start, character: start.character + 1 });
                return { range: { start, end }, severity: d.category === 'Error' ? 1 : 2,
                    code: d.code, source: 'NEXCODE TS', message: d.message };
            }));
        }
        void this.messages.info(files.length + ' open sources checked. ' + result.diagnostics.length +
            ' diagnostics in Problems. Only open buffers and compiler libraries were included.' + (result.truncated ? ' Results limited.' : ''));
    }
}
