import URI from '@theia/core/lib/common/uri';
import { wslPath } from './tool-plans';
import { editor, Uri, Range } from '@theia/monaco-editor-core';
import { TestViewContribution } from '@theia/test/lib/browser/view/test-view-contribution';
import { injectable, inject } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { isWindows } from '@theia/core/lib/common/os';
import { SingleTextInputDialog } from '@theia/core/lib/browser/dialogs';
import { QuickPickService } from '@theia/core/lib/common/quick-pick-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { WorkspaceSession } from './workspace-session';
import { PermissionService, PermissionKind } from './permission-service';
import { firstConflict, plans, argument, executable, runFile, templates, Plan } from './tool-plans';
import { getProjectNameValidationError } from './project-name';
import { createPythonLaunchFile } from '../common/python-debug-config';
import { createNodeLaunchFile } from '../common/node-debug-config';

@injectable()
export class ToolActions implements CommandContribution {
    private runtimes: Record<string,string> = {};
    constructor(@inject(TestViewContribution) private testView: TestViewContribution,
        @inject(TerminalService) private terminals: TerminalService,
        @inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(WorkspaceTrustService) private trust: WorkspaceTrustService,
        @inject(WorkspaceSession) private session: WorkspaceSession,
        @inject(PermissionService) private permissions: PermissionService,
        @inject(QuickPickService) private picks: QuickPickService,
        @inject(EditorManager) private editors: EditorManager,
        @inject(FileService) private fs: FileService,
        @inject(MessageService) private messages: MessageService) {
        session.onDidSwitch(() => { this.runtimes = {}; });
    }
    registerCommands(commands: CommandRegistry): void {
        const register = (id: string, label: string, action: () => Promise<unknown>) =>
            commands.registerCommand({ id: 'nexcode.tools.' + id, label: 'NEXCODE: ' + label }, {
                execute: async () => { try { await action(); } catch (e) { void this.messages.error(e instanceof Error ? e.message : 'Action failed.'); } }
            });
        const choose = async (labels: string[], placeholder: string) =>
            (await this.picks.show(labels.map(label => ({ label })), { placeholder }))?.label;
        const input = (title: string) => new SingleTextInputDialog({ title }).open();
        const root = async () => {
            await this.workspace.ready;
            const folders = this.workspace.tryGetRoots().filter(r => r.resource.scheme === 'file' && !r.isSymbolicLink);
            if (!folders.length) throw new Error('Open a local folder first.');
            if (folders.length === 1) return folders[0].resource;
            const choice = await choose(folders.map(f => f.resource.toString()), 'Choose workspace folder');
            return folders.find(f => f.resource.toString() === choice)?.resource;
        };
        const createLaunchFile = async (description: string, launchFile: object): Promise<void> => {
            const epoch = this.session.epoch;
            const location = await root();
            if (!location) return;
            if (!await this.trust.getWorkspaceTrust()) throw new Error('Debug setup is unavailable in Restricted Mode.');
            const valid = () => epoch === this.session.epoch && this.trust.currentWorkspaceTrust === true
                && this.permissions.get('workspace-edit') !== 'deny' && this.permissions.get('workspace-read') !== 'deny'
                && this.workspace.tryGetRoots().some(folder => !folder.isSymbolicLink && folder.resource.isEqual(location));
            if (!valid()) throw new Error('Workspace changed or read/edit access is blocked. Review Permissions.');
            if (!window.confirm(`Create .theia/launch.json for ${description} in ${location.path.fsPath()}?`)) return;
            const directory = location.resolve('.theia');
            if (!await this.fs.exists(directory) && valid()) await this.fs.createFolder(directory);
            if (!valid() || (await this.fs.resolve(directory)).isSymbolicLink) {
                throw new Error('Configuration directory not available or permissions changed.');
            }
            const file = directory.resolve('launch.json');
            if (await this.fs.exists(file) || !valid()) throw new Error('Existing configuration or permissions changed.');
            await this.fs.create(file, JSON.stringify(launchFile, null, 2), { overwrite: false });
            if (valid()) await this.editors.open(file);
        };
        const launch = async (plan: Plan, location?: import('@theia/core/lib/common/uri').default) => {
            const epoch = this.session.epoch;
            const folder = location ?? await root();
            if (!folder) return;
            if (!await this.trust.getWorkspaceTrust()) {
                throw new Error('Run is unavailable in Restricted Mode. Review Workspace Trust before running project code.');
            }
            const gates: PermissionKind[] = ['shell','workspace-read',...plan.gates];
            const valid = () => epoch === this.session.epoch && this.trust.currentWorkspaceTrust === true &&
                this.workspace.tryGetRoots().some(f => !f.isSymbolicLink && f.resource.scheme === 'file' && f.resource.isEqual(folder)) &&
                gates.every(g => this.permissions.get(g) !== 'deny');
            if (!valid()) throw new Error('Workspace changed or permission denied. Check ' + gates.join(', '));
            const cwd = folder.path.fsPath();
            if (!window.confirm(plan.label + '\n' + cwd + '\n' + JSON.stringify(plan.args) + '\nRun with your account privileges? Project scripts and hooks may execute.')) return;
            const terminal = await this.terminals.newTerminal({ title: plan.label, cwd: folder.toString(), destroyTermOnClose: true });
            const switched = this.session.onDidSwitch(() => terminal.dispose());
            const revoked = this.permissions.onDidChange(() => { if (!valid()) terminal.dispose(); });
            terminal.disposed.connect(() => { switched.dispose(); revoked.dispose(); });
            try {
                if (!valid()) return terminal.dispose();
                await this.terminals.open(terminal);
                if (!valid()) return terminal.dispose();
                await terminal.start();
                if (!valid() || terminal.isDisposed) return terminal.dispose();
                await terminal.executeCommand({ cwd, args: plan.args });
            } catch (e) { terminal.dispose(); throw e; }
        };
        for (const plan of plans) register(plan.label.replace(/\W/g, ''), plan.label, () => launch(plan));
        register('choose', 'Developer Tools', async () => {
            const choice = await choose(plans.map(p => p.label), 'Run a project command');
            const plan = plans.find(p => p.label === choice);
            if (plan) await launch(plan);
        });
        register('runtime', 'Select Interpreter or Compiler', async () => {
            const epoch = this.session.epoch;
            const name = await choose(['node','python','java','javac','gcc','g++'], 'Choose a runtime');
            if (!name) return;
            const path = await input('Executable for ' + name + ' (session only)');
            if (path && epoch === this.session.epoch) this.runtimes[name] = executable(path);
        });
        register('probe', 'Check Compiler or Runtime Version', async () => {
            const name = await choose(['node','python','java','javac','gcc','g++','go','git','docker'], 'Check installed tool');
            if (name) await launch({ label: 'Detect '+name, args: [this.runtimes[name] ?? name, name === 'go' ? 'version' : '--version'], gates: [] });
        });
        for (const mode of ['Run or Compile Current File', 'Run Compiled File', 'Profile Node File']) {
            register(mode.replace(/ /g,''), mode, async () => {
                const view = this.editors.currentEditor;
                const folder = view && this.workspace.getWorkspaceRootUri(view.editor.uri);
                const path = view && folder?.relative(view.editor.uri)?.toString();
                if (!view || !folder || !path || view.editor.document.dirty) throw new Error('Select a saved workspace file first.');
                let args = runFile(path, this.runtimes, isWindows, mode === 'Profile Node File');
                if (mode === 'Run Compiled File') {
                    if (!args.includes('-o')) throw new Error('Select the C/C++ source you compiled.');
                    args = [args[args.length - 1]];
                }
                await launch({ label: mode, args, gates: ['workspace-edit'] }, folder);
            });
        }
        if (isWindows) register('wslFolder', 'Open WSL Workspace Folder', async () => {
            const epoch = this.session.epoch;
            const valid = () => epoch === this.session.epoch && this.permissions.get('workspace-read') !== 'deny'
                && this.permissions.get('network') !== 'deny';
            const distro = await input('WSL distribution name');
            const path = distro && await input('Absolute Linux folder, for example /home/user/project');
            if (!distro || !path) return;
            const uri = new URI(wslPath(distro, path));
            if (!valid()) throw new Error('Check workspace read and network permissions.');
            if (!window.confirm('Open ' + uri.toString() + ' through Windows WSL sharing? Tools will still run on Windows.')) return;
            const stat = await this.fs.resolve(uri);
            if (!valid()) return;
            if (!stat.isDirectory || stat.isSymbolicLink) throw new Error('Select a regular WSL directory.');
            this.workspace.open(uri, { preserveWindow: false });
        });
        register('ssh', 'SSH to Configured Host', async () => {
            const host = await input('Trusted SSH host alias');
            if (host) await launch({ label:'SSH', args:['ssh','-o','StrictHostKeyChecking=yes',argument(host)], gates:['network','secret'] });
        });
        register('package', 'Manage npm Package', async () => {
            const op = await choose(['install','update','uninstall'], 'Package operation');
            const name = op && await input('Package name');
            if (!op || !name) return;
            if (!/^(?:@[a-z0-9_-]+\/)?[a-z0-9][a-z0-9_.-]*$/.test(name)) throw new Error('Enter a registry package name.');
            await launch({label:'npm '+op,args:['npm',op,name],gates:['network','workspace-edit','install',...(op==='uninstall'?['delete' as const]:[])]});
        });
        register('testExplorer', 'Open Test Explorer', () => this.testView.openView({ activate: true }));
        register('conflict', 'Review Next Merge Conflict', async () => {
            const epoch = this.session.epoch;
            const uri = this.editors.currentEditor?.editor.uri;
            const model = uri && editor.getModel(Uri.parse(uri.toString()));
            const valid = () => epoch === this.session.epoch && this.permissions.get('workspace-read') !== 'deny'
                && this.permissions.get('workspace-edit') !== 'deny';
            if (!uri || !model || !this.workspace.getWorkspaceRootUri(uri) || !valid()) throw new Error('Choose a workspace file with read and edit permission.');
            const version = model.getVersionId();
            const conflict = firstConflict(model.getValue());
            if (!conflict) return this.messages.info('No remaining merge markers.');
            const panel = document.createElement('dialog');
            panel.style.cssText = 'background:var(--theia-editor-background);color:var(--theia-foreground);width:80vw;max-width:1000px';
            const title = document.createElement('h2');
            title.textContent = 'Merge conflict at line ' + conflict.start;
            const columns = document.createElement('div');
            columns.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:12px';
            panel.append(title,columns);
            for (const [label,source] of [['Current',conflict.ours],['Incoming',conflict.theirs]]) {
                const tab = document.createElement('label');
                const area = document.createElement('textarea');
                area.readOnly = true;
                area.style.cssText = 'display:block;width:100%;height:35vh;background:var(--theia-input-background);color:var(--theia-input-foreground)';
                area.value = source;
                tab.append(label,area);
                columns.append(tab);
            }
            const cancel = () => panel.close();
            const a = this.session.onDidSwitch(cancel);
            const b = this.permissions.onDidChange(cancel);
            panel.onclose = () => { a.dispose(); b.dispose(); panel.remove(); };
            for (const [label, text] of [['Accept current',conflict.ours],['Accept incoming',conflict.theirs],['Keep both',conflict.ours+conflict.theirs],['Cancel','']]) {
                const button = document.createElement('button');
                button.className = 'theia-button';
                button.textContent = label;
                button.onclick = () => {
                    cancel();
                    if (label === 'Cancel' || !valid()) return;
                    if (model.isDisposed() || model.getVersionId() !== version) { void this.messages.warn('File changed. Reopen review.'); return; }
                    const range = new Range(conflict.start,1,conflict.end,model.getLineMaxColumn(conflict.end));
                    model.pushStackElement();
                    model.pushEditOperations([], [{ range, text: text.replace(/\r?\n$/, '') }], () => null);
                    model.pushStackElement();
                };
                panel.append(button);
            }
            document.body.append(panel);
            panel.showModal();
        });
        register('debugConfig', 'Create Python Launch Configuration',
            () => createLaunchFile('Python debugpy', createPythonLaunchFile()));
        register('nodeDebugConfig', 'Create Node.js Launch Configuration',
            () => createLaunchFile('Node.js', createNodeLaunchFile()));
        register('template', 'Create Project from Template', async () => {
            const epoch = this.session.epoch;
            const base = await root();
            const kind = base && await choose(Object.keys(templates), 'Project type');
            const name = kind && await input('New subfolder name');
            if (!base || !kind || !name) return;
            const invalid = getProjectNameValidationError(name);
            if (invalid) throw new Error(invalid);
            const target = base.resolve(name);
            const check = () => {
                if (epoch !== this.session.epoch || this.permissions.get('workspace-edit') === 'deny' || this.permissions.get('workspace-read') === 'deny') throw new Error('Workspace or permission changed.');
            };
            check();
            if (!window.confirm('Create ' + kind + ' project in ' + target.path.fsPath() + '?')) return;
            if (await this.fs.exists(target)) throw new Error('Folder already exists.');
            check();
            await this.fs.createFolder(target);
            for (const [file, text] of Object.entries(templates[kind])) {
                check();
                await this.fs.create(target.resolve(file), text, { overwrite: false });
            }
            check();
            await this.workspace.openWorkspace(target);
        });
    }
}
