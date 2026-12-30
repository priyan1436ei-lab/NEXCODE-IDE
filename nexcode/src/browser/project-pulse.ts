import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { RemoteConnectionProvider, ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { ProblemManager } from '@theia/markers/lib/browser/problem/problem-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { metricsPath, WorkbenchMetrics } from '../common/workbench-metrics';
import { GitService } from '../common/git-service';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';

@injectable()
export class ProjectPulse implements CommandContribution {
    private metrics?: WorkbenchMetrics;

    constructor(@inject(RemoteConnectionProvider) private connection: ServiceConnectionProvider,
        @inject(MessageService) private messages: MessageService,
        @inject(GitService) private git: GitService,
        @inject(WorkspaceSession) private session: WorkspaceSession,
        @inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(PermissionService) private permissions: PermissionService,
        @inject(EditorManager) private editors: EditorManager,
        @inject(TerminalService) private terminals: TerminalService,
        @inject(ProblemManager) private problems: ProblemManager) {}

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.pulse', label: 'NEXCODE: Project Pulse' }, {
            execute: () => this.show(commands)
        });
    }
    private show(commands: CommandRegistry): void {
        if (document.querySelector('dialog.nx-pulse')) return;
        const panel = document.createElement('dialog');
        panel.className = 'nx-pulse';
        panel.setAttribute('aria-label', 'Project Pulse');
        const el = (tag: string, label: string, parent: HTMLElement = panel) => {
            const node = document.createElement(tag);
            node.textContent = label;
            parent.append(node);
            return node;
        };
        const root = this.workspace.tryGetRoots();
        const epoch = this.session.epoch;
        const current = () => panel.open && epoch === this.session.epoch;
        const readable = () => this.permissions.get('workspace-read') === 'allow';
        const header = el('header', '');
        el('h2', 'Project Pulse', header);
        el('button', 'Close', header).onclick = () => panel.close();
        el('p', readable() ? root.map(r => r.resource.path.base).join(' · ') || 'No project open' : 'Workspace details restricted');
        const cards = el('section', '');
        const card = (name: string) => {
            const box = el('div', '', cards);
            el('span', name, box);
            return el('strong', '—', box);
        };
        const files = card('Project editors');
        const terminals = card('Live shells');
        const diagnostics = card('Errors / warnings');
        const operations = card('Tracked tasks');
        const memory = card('Backend RAM · RSS');
        const cpu = card('CPU · one core');
        const health = el('p', 'Connecting to backend…');
        health.className = 'nx-health';
        const latency = el('p', 'Measuring backend response…');
        latency.className = 'nx-response';
        const tasks = el('p', '');
        tasks.className = 'nx-running';
        const history = el('details', '');
        const heading = el('summary', 'Recent operations', history);
        const entries = el('ol', '', history);
        const clear = el('button', 'Clear history', history) as HTMLButtonElement;
        let previous = '';
        const renderHistory = () => {
            const recent = this.session.history;
            heading.textContent = 'Recent operations (' + recent.length + ')';
            clear.disabled = !recent.length;
            const key = JSON.stringify(recent);
            if (key === previous) return;
            previous = key;
            entries.replaceChildren();
            for (const item of recent) el('li', item, entries);
        };
        clear.onclick = () => { this.session.clearHistory(); renderHistory(); };
        const update = () => {
            if (!current() || document.hidden) return;
            if (readable()) {
                const views = this.editors.all.filter(v => !v.isDisposed && root.some(r => r.resource.isEqualOrParent(v.editor.uri)));
                files.textContent = views.length + ' open · ' + views.filter(v => v.saveable.dirty).length + ' unsaved';
                const stats = this.problems.getProblemStat();
                diagnostics.textContent = stats.errors + ' / ' + stats.warnings;
            }
            terminals.textContent = String(this.terminals.all.filter(t => t.terminalId >= 0 && !t.isDisposed && !t.exitStatus).length);
        };
        const refreshTasks = () => {
            if (!current()) return;
            renderHistory();
            const running = this.session.summary();
            tasks.classList.toggle('active', running.length > 0);
            operations.textContent = String(this.session.count);
            tasks.textContent = running.join(' · ') || 'No tracked operations running';
        };
        let last: Awaited<ReturnType<WorkbenchMetrics['sample']>> | undefined;
        let sampling = false;
        const sample = async () => {
            if (!current() || document.hidden) return;
            update();
            if (sampling) return;
            sampling = true;
            const started = performance.now();
            const slow = window.setTimeout(() => {
                if (current()) {
                    latency.textContent = 'Response over 6 seconds';
                    health.textContent = 'Waiting for backend. Previous readings may be stale.';
                    memory.textContent = cpu.textContent = '—';
                }
            }, 6000);
            try {
                this.metrics ??= this.connection.createProxy<WorkbenchMetrics>(metricsPath);
                const now = await this.metrics.sample();
                if (!current()) return;
                latency.textContent = 'Round trip ' + Math.round(performance.now() - started) + ' ms · Backend queue ' + now.queueMs + ' ms';
                memory.textContent = now.rssMiB + ' MiB';
                cpu.textContent = last && now.atMs > last.atMs && now.cpuMicros >= last.cpuMicros
                    ? ((now.cpuMicros - last.cpuMicros) / (now.atMs - last.atMs) / 10).toFixed(1) + '%' : 'Sampling…';
                health.textContent = 'Backend online · Heap ' + now.heapMiB + ' MiB · Uptime ' +
                    Math.floor(now.uptimeSeconds / 60) + 'm ' + now.uptimeSeconds % 60 + 's';
                last = now;
            } catch {
                latency.textContent = 'Response unavailable';
                last = undefined;
                memory.textContent = cpu.textContent = 'Unavailable';
                health.textContent = 'Backend unavailable. Retrying automatically…';
            } finally { window.clearTimeout(slow); sampling = false; }
        };
        const repo = el('p', 'Git status is checked on demand.');
        repo.setAttribute('role', 'status');
        repo.setAttribute('aria-label', 'Repository summary');
        const actions = el('footer', '');
        const inspect = el('button', 'Check Git', actions) as HTMLButtonElement;
        inspect.disabled = root.length !== 1 || root[0].isSymbolicLink || !readable();
        if (inspect.disabled) repo.textContent = !readable() ? 'Allow workspace read access in Permissions to check Git.'
            : 'Open one local folder to check Git.';
        inspect.onclick = async () => {
            if (!current() || !readable() || inspect.disabled) return;
            inspect.disabled = true;
            repo.textContent = 'Reading Git status…';
            try {

                const info = await this.session.track('Reading Git status', () => this.git.inspect(root[0].resource.path.fsPath()));
                if (current() && readable()) repo.textContent = info.branch + ' · ' + info.status.length + ' changed · ' + info.conflicts.length + ' conflicts';
            } catch { repo.textContent = 'Git status unavailable for this folder.'; }
            finally { inspect.disabled = false; }
        };
        for (const [label, command] of [['Tests','requirements'], ['Diagnostics','language'], ['Agent','agent'], ['Security','security'], ['Permissions','permissions']]) {
            el('button', label, actions).onclick = () => {
                panel.close();
                void commands.executeCommand('nexcode.open.' + command).catch(() => this.messages.error('Could not open ' + label + '.'));
            };
        }
        const switched = this.session.onDidSwitch(() => panel.close());
        const changed = this.permissions.onDidChange(() => panel.close());
        document.body.append(panel);
        panel.showModal();
        const activity = this.session.onActivity(refreshTasks);
        refreshTasks();
        void sample();
        const timer = window.setInterval(() => void sample(), 3000);
        panel.onclose = () => { window.clearInterval(timer); activity.dispose(); switched.dispose(); changed.dispose(); panel.remove(); };
    }
}
