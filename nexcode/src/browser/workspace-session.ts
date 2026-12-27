import { inject, injectable } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { SessionState } from './session-state';

@injectable()
export class WorkspaceSession {
    private readonly state = new SessionState();
    private readonly switched = new Emitter<void>();
    private readonly changed = new Emitter<void>();
    readonly onDidSwitch = this.switched.event;
    readonly onDidChangeFiles = this.changed.event;
    get key(): string { return this.state.key; }
    get epoch(): number { return this.state.epoch; }
    get tasks(): readonly string[] { return this.state.tasks; }

    get count(): number { return this.state.count; }
    get history(): readonly string[] { return this.state.history; }
    clearHistory(): void { this.state.clearHistory(); }
    summary(): string[] { return this.state.summary(); }

    constructor(@inject(WorkspaceService) workspace: WorkspaceService,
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
    scope<T extends import('@theia/core/lib/browser').BaseWidget>(widget: T): T {
        const subscription = this.onDidSwitch(() => widget.dispose());
        widget.disposed.connect(() => subscription.dispose());
        return widget;
    }

    async track<T>(label: string, run: () => Promise<T>): Promise<T> {
        const finish = this.state.start(label);
        this.render();
        let rejected = true;
        try {
            const value = await run();
            rejected = false;
            return value;
        } finally { if (finish(rejected)) this.render(); }
    }

    private render(): void {
        const tasks = this.state.summary();
        const id = 'nexcode.workspace.operations';
        if (!tasks.length) { void this.status.removeElement(id); return; }
        void this.status.setElement(id, { alignment: StatusBarAlignment.LEFT, priority: 10,
            text: '$(sync~spin) ' + (tasks.length === 1 ? tasks[0] : this.count + ' active tasks'),
            tooltip: tasks.join(' • ') });
    }
}
