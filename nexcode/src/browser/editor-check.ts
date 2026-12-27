import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService, DisposableCollection, Emitter } from '@theia/core/lib/common';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import URI from '@theia/core/lib/common/uri';
import { ProjectTools } from './project-tools';
import { ProblemManager } from '@theia/markers/lib/browser/problem/problem-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { LanguageResult, safeSourcePath } from '../common/language-analysis';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';

const owner = 'nexcode.open-editors';

@injectable()
export class EditorCheck implements CommandContribution {
    private sequence = 0;
    private timer?: number;
    private subscriptions = new DisposableCollection();
    private sources = new Map<string, URI>();
    private readonly update = new Emitter<void>();
    readonly onChange = this.update.event;
    live = false;
    status = 'Live checks are off.';
    diagnostics: LanguageResult['diagnostics'] = [];

    constructor(
        @inject(EditorManager) private readonly editors: EditorManager,
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(ProblemManager) private readonly problems: ProblemManager,
        @inject(ProjectTools) private readonly tools: ProjectTools,
        @inject(MessageService) private readonly messages: MessageService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceSession) session: WorkspaceSession
    ) {
        session.onDidSwitch(() => this.setLive(false));
        session.onDidChangeFiles(() => { if (this.live) this.schedule(); else this.clear(); });
        this.permissions.onDidChange(() => {
            if (this.permissions.get('workspace-read') !== 'allow') this.setLive(false);
        });
        this.editors.onCreated(view => {
            if (this.live && safeSourcePath(view.editor.uri.path.base)) this.schedule();
        });
    }

    registerCommands(commands: CommandRegistry): void {
        this.tools.register(commands, () => this.live);
        commands.registerCommand({ id: 'nexcode.live', label: 'NEXCODE: Toggle JS/TS Project Intelligence' }, {
            execute: () => this.setLive(!this.live)
        });
        commands.registerCommand({ id: 'nexcode.checkOpenEditors', label: 'NEXCODE: Check Open JS/TS Editors' }, {
            execute: () => this.check(false)
        });
    }

    private clear(): void {
        this.sequence++;
        window.clearTimeout(this.timer);
        this.subscriptions.dispose();
        this.subscriptions = new DisposableCollection();
        for (const view of this.sources.values()) this.problems.setMarkers(view, owner, []);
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
        if (!view) return;
        const permission = this.permissions.get('workspace-read');
        if (permission === 'deny' || (permission === 'ask' && !window.confirm('Navigate to this open source location?'))) return;
        const start = { line: point.line - 1, character: point.column - 1 };
        try {
            await this.editors.open(view, { mode: 'activate', selection: { start, end: start } });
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
        if (permission === 'ask' && !window.confirm('Index workspace JS/TS sources and analyze unsaved text locally?')) return;
        this.clear();
        const token = this.sequence;
        this.report('Checking open editors…');
        const changed = (): void => this.schedule();
        try {
            const roots = await this.workspace.roots;
            if (token !== this.sequence) return;
            if (permission !== this.permissions.get('workspace-read')) { this.setLive(false); return; }
            const entries = new Map<string, { root: URI; entry: string }>();
            for (const widget of this.editors.all) {
                if (widget.isDisposed) continue;
                const root = this.workspace.getWorkspaceRootUri(widget.editor.uri);
                const entry = root?.relative(widget.editor.uri)?.toString();
                if (!root || !entry || !safeSourcePath(entry)) continue;
                entries.set(root.toString(), { root, entry });
                this.subscriptions.push(widget.editor.onDocumentContentChanged(changed));
                widget.disposed.connect(changed);
                this.subscriptions.push({ dispose: () => widget.disposed.disconnect(changed) });
            }
            if (!entries.size) throw new Error('Open a JS/TS file in a workspace folder.');
            let count = 0;
            let limited = false;
            const diagnostics: LanguageResult['diagnostics'] = [];
            for (const { root, entry } of entries.values()) {
                const { result, all } = await this.tools.run(root, { entry }, permission === 'ask');
                if (token !== this.sequence || permission !== this.permissions.get('workspace-read')) return;
                count += all.size;
                limited ||= result.truncated;
                for (const d of result.diagnostics) {
                    const path = roots.length > 1 ? (roots.findIndex(r => r.resource.isEqual(root)) + 1) + '/' + d.path : d.path;
                    this.sources.set(path, root.resolve(d.path));
                    diagnostics.push({ ...d, path });
                }
            }
            this.diagnostics = diagnostics;
            for (const [path, uri] of this.sources) {
                this.problems.setMarkers(uri, owner, diagnostics.filter(d => d.path === path).map(d => {
                    const start = { line: d.line - 1, character: d.column - 1 };
                    return { range: { start, end: { ...start, character: start.character + 1 } }, severity: d.category === 'Error' ? 1 : 2,
                        code: d.code, source: 'NEXCODE TS', message: d.message };
                }));
            }
            this.report(count + ' project sources checked. ' + diagnostics.length + ' diagnostics in Problems.' + (limited ? ' Results limited.' : ''));
            if (!automatic) void this.messages.info(this.status);
        } catch (error) {
            if (token !== this.sequence) return;
            this.report(error instanceof Error ? error.message : String(error));
            if (!automatic) void this.messages.error(this.status);
        }
    }
}
