import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService, DisposableCollection, Emitter } from '@theia/core/lib/common';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { EditorWidget } from '@theia/editor/lib/browser/editor-widget';
import { ProblemManager } from '@theia/markers/lib/browser/problem/problem-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { LanguageAnalysis, LanguageResult, safeSourcePath, MAX_LANGUAGE_BYTES, MAX_LANGUAGE_FILES } from '../common/language-analysis';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';

const owner = 'nexcode.open-editors';

@injectable()
export class EditorCheck implements CommandContribution {
    private sequence = 0;
    private timer?: number;
    private subscriptions = new DisposableCollection();
    private sources = new Map<string, EditorWidget>();
    private readonly update = new Emitter<void>();
    readonly onChange = this.update.event;
    live = false;
    status = 'Live checks are off.';
    diagnostics: LanguageResult['diagnostics'] = [];

    constructor(
        @inject(EditorManager) private readonly editors: EditorManager,
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(ProblemManager) private readonly problems: ProblemManager,
        @inject(LanguageAnalysis) private readonly analysis: LanguageAnalysis,
        @inject(MessageService) private readonly messages: MessageService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceSession) session: WorkspaceSession
    ) {
        session.onDidSwitch(() => this.setLive(false));
        this.editors.onCreated(view => {
            if (this.live && safeSourcePath(view.editor.uri.path.base)) this.schedule();
        });
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.checkOpenEditors', label: 'NEXCODE: Check Open JS/TS Editors' }, {
            execute: () => this.check(false)
        });
    }

    private clear(): void {
        this.sequence++;
        window.clearTimeout(this.timer);
        this.subscriptions.dispose();
        this.subscriptions = new DisposableCollection();
        for (const view of this.sources.values()) this.problems.setMarkers(view.editor.uri, owner, []);
        this.sources.clear();
        this.diagnostics = [];
    }

    private report(text: string): void {
        this.status = text;
        this.update.fire();
    }

    setLive(enabled: boolean): void {
        this.clear();
        this.live = enabled && this.permissions.get('workspace-read') === 'allow';
        if (this.live) this.schedule();
        else this.report(enabled ? 'Live checks require workspace read set to Allow. Use a manual check for Ask.' : 'Live checks are off.');
    }

    private schedule(): void {
        this.clear();
        if (!this.live) {
            this.report('Source changed. Run the check again.');
            return;
        }
        // Keep observing edits during the quiet period, without repeatedly capturing text.
        const postpone = (): void => {
            window.clearTimeout(this.timer);
            this.timer = window.setTimeout(() => void this.check(true), 650);
        };
        for (const view of this.editors.all) {
            if (!view.isDisposed && safeSourcePath(view.editor.uri.path.base)) {
                this.subscriptions.push(view.editor.onDocumentContentChanged(postpone));
            }
        }
        this.report('Waiting for edits…');
        postpone();
    }

    async navigate(index: number): Promise<void> {
        const point = this.diagnostics[index];
        const view = point && this.sources.get(point.path);
        if (!view || view.isDisposed) return;
        const permission = this.permissions.get('workspace-read');
        if (permission === 'deny' || (permission === 'ask' && !window.confirm('Navigate to this open source location?'))) return;
        const start = { line: point.line - 1, character: point.column - 1 };
        try {
            await this.editors.open(view.editor.uri, { mode: 'activate', selection: { start, end: start } });
        } catch (error) { void this.messages.error(String(error)); }
    }

    private async check(automatic: boolean): Promise<void> {
        const permission = this.permissions.get('workspace-read');
        if (permission !== 'allow' && this.live) {
            this.setLive(false);
            this.report('Live checks stopped. Workspace read permission changed.');
        }
        if (automatic && !this.live) return;
        if (permission === 'deny') {
            this.clear();
            this.report('Workspace read permission denied.');
            if (!automatic) void this.messages.warn(this.status);
            return;
        }
        if (permission === 'ask' && !window.confirm('Analyze open JS/TS buffers locally, including unsaved text?')) return;
        this.clear();
        const token = this.sequence;
        this.report('Checking open editors…');
        const changed = (): void => this.schedule();
        try {
            const roots = await this.workspace.roots;
            if (token !== this.sequence) return;
            if (permission !== this.permissions.get('workspace-read')) { this.setLive(false); return; }
            if (roots.length !== 1 || roots[0].isSymbolicLink) throw new Error('Open a single non-linked project folder.');
            for (const widget of this.editors.all) {
                if (widget.isDisposed) continue;
                const path = roots[0].resource.relative(widget.editor.uri)?.toString();
                if (path && safeSourcePath(path)) this.sources.set(path, widget);
            }
            for (const view of this.sources.values()) {
                this.subscriptions.push(view.editor.onDocumentContentChanged(changed));
                view.disposed.connect(changed);
                this.subscriptions.push({ dispose: () => { view.disposed.disconnect(changed); } });
            }
            if (!this.sources.size || this.sources.size > MAX_LANGUAGE_FILES) throw new Error('Open 1–64 JavaScript or TypeScript files in this folder.');
            let bytes = 0;
            const encoder = new TextEncoder();
            const files = Array.from(this.sources, ([path, view]) => {
                const text = (view.editor.document as { getText?: () => string }).getText?.();
                if (text === undefined) throw new Error('An open editor does not support text snapshots.');
                if (text.length > MAX_LANGUAGE_BYTES - bytes || (bytes += encoder.encode(text).length) > MAX_LANGUAGE_BYTES) {
                    throw new Error('Open source buffers exceed 1 MiB.');
                }
                return { path, text };
            });
            const result = await this.analysis.analyze({ files, entry: files[0].path });
            if (token !== this.sequence) return;
            if (permission !== this.permissions.get('workspace-read')) { this.setLive(false); return; }
            this.diagnostics = result.diagnostics;
            for (const [path, view] of this.sources) {
                this.problems.setMarkers(view.editor.uri, owner, result.diagnostics.filter(d => d.path === path).map(d => {
                    const start = { line: d.line - 1, character: d.column - 1 };
                    const end = view.editor.document.toValidPosition({ ...start, character: start.character + 1 });
                    return { range: { start, end }, severity: d.category === 'Error' ? 1 : 2,
                        code: d.code, source: 'NEXCODE TS', message: d.message };
                }));
            }
            this.report(files.length + ' open sources checked. ' + result.diagnostics.length +
                ' diagnostics in Problems.' + (result.truncated ? ' Results limited.' : ''));
            if (!automatic) void this.messages.info(this.status);
        } catch (error) {
            if (token !== this.sequence) return;
            this.report(error instanceof Error ? error.message : String(error));
            if (!automatic) void this.messages.error(this.status);
        }
    }
}
