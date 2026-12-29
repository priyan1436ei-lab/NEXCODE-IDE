import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import { Emitter } from '@theia/core/lib/common';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { SessionState, TestCounts } from './session-state';

@injectable()
export class WorkspaceSession {
    private readonly state = new SessionState();
    private ticker?: number;
    private readonly activity = new Emitter<void>();
    readonly onActivity = this.activity.event;
    private readonly switched = new Emitter<void>();
    private readonly changed = new Emitter<void>();
    readonly onDidSwitch = this.switched.event;
    readonly onDidChangeFiles = this.changed.event;
    get key(): string { return this.state.key; }
    get epoch(): number { return this.state.epoch; }
    get tasks(): readonly string[] { return this.state.tasks; }

    get count(): number { return this.state.count; }
    get history(): readonly string[] { return this.state.history; }
    clearHistory(): void { this.state.clearHistory(); this.render(); }
    summary(): string[] { return this.state.summary(); }

    constructor(@inject(FrontendApplicationStateService) private readonly appState: FrontendApplicationStateService,
        @inject(WorkspaceService) private readonly workspace: WorkspaceService,
        @inject(WorkspaceTrustService) trust: WorkspaceTrustService,
        @inject(FileService) files: FileService,
        @inject(StatusBar) private readonly status: StatusBar) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const update = (): void => {
            const roots = workspace.tryGetRoots().map(root => root.resource.toString());
            if (this.state.switchTo(roots, workspace.workspace?.resource.toString() ?? '', trust.currentWorkspaceTrust)) {
                clearTimeout(timer);
                timer = undefined;
                this.render();
                this.switched.fire();
            }
        };
        update();
        workspace.onWorkspaceChanged(update);
        workspace.onWorkspaceLocationChanged(update);
        trust.onDidChangeWorkspaceTrust(update);
        files.onDidFilesChange(event => {
            if (timer !== undefined) return;
            const roots = workspace.tryGetRoots();
            if (!event.changes.some(change => roots.some(root => root.resource.isEqualOrParent(change.resource)))) return;
            const epoch = this.epoch;
            timer = setTimeout(() => {
                timer = undefined;
                if (epoch === this.epoch) this.changed.fire();
            }, 250);
        });
    }

    // WidgetManager caches an open view. Destroy its project-specific state on switch.
    async scope<T extends import('@theia/core/lib/browser').BaseWidget>(create: () => T): Promise<T> {
        // Resolve roots before constructing project-specific views. A trust prompt
        // can need the shell, so never block layout restoration on that prompt.
        await this.workspace.ready;
        const widget = create();
        const subscription = this.onDidSwitch(() => {
            if (widget.isAttached || this.appState.state === 'ready') {
                widget.dispose();
            } else {
                // The layout restorer can still hold an unattached widget. Disposing
                // it now would insert an empty, unselectable tab into the dock.
                void this.appState.reachedState('initialized_layout').then(() => widget.dispose());
            }
        });
        widget.disposed.connect(() => subscription.dispose());
        return widget;
    }

    async track<T>(label: string, run: () => Promise<T>, counts?: (value: T) => TestCounts): Promise<T> {
        const finish = this.state.start(label);
        this.render();
        let rejected = true;
        let result: TestCounts | undefined;
        try {
            const value = await run();
            result = counts?.(value);
            rejected = false;
            return value;
        } finally { if (finish(rejected, result)) this.render(); }
    }

    private render(): void {
        if (this.count && this.ticker === undefined) {
            this.ticker = window.setInterval(() => this.render(), 1000);
        } else if (!this.count && this.ticker !== undefined) {
            window.clearInterval(this.ticker);
            this.ticker = undefined;
        }
        this.activity.fire();
        const tasks = this.summary();
        const latest = this.history[0];
        const text = tasks.length
            ? '$(sync~spin) ' + (this.count === 1 ? tasks[0] : this.count + ' active tasks')
            : latest ? '$(history) ' + latest : '$(pulse) Activity';
        void this.status.setElement('nexcode.workspace.operations', {
            alignment: StatusBarAlignment.LEFT, priority: 10, command: 'nexcode.pulse',
            text, tooltip: [...tasks, latest, 'Open Project Pulse'].filter(Boolean).join(' • ')
        });
    }
}
