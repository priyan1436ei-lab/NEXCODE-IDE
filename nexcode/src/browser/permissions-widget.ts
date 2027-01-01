import { StudioWidget } from './studio-widget';
import { inject, injectable } from '@theia/core/shared/inversify';
import { PermissionKind, PermissionMode, PermissionService } from './permission-service';

@injectable()
export class PermissionsWidget extends StudioWidget {
    static readonly ID = 'nexcode.permissions';

    constructor(@inject(PermissionService) private readonly permissions: PermissionService) {
        super();
        this.id = PermissionsWidget.ID;
        this.title.label = 'Permissions';
        this.title.caption = 'Review NEXCODE action permissions';
        this.title.iconClass = 'codicon codicon-shield';
        this.addClass('nexcode-permissions-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-permissions-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Permission Dashboard';
        const note = document.createElement('p');
        note.className = 'nexcode-permissions-note';
        note.textContent = 'Choices apply to this workspace. Previous global grants are not transferred. These controls apply to NEXCODE actions and do not sandbox extensions.';

        const labels: Record<PermissionKind, string> = {
            'workspace-read': 'Workspace reads',
            'workspace-edit': 'Workspace edits',
            shell: 'Shell commands',
            network: 'Network access',
            install: 'Package installation',
            delete: 'File deletion',
            secret: 'Secret access',
            deploy: 'Deployment'
        };
        const summary = document.createElement('section');
        summary.className = 'nx-access-summary';
        const counts = document.createElement('strong');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const fields = new Map<PermissionKind, HTMLSelectElement>();
        const sync = () => {
            const policy = this.permissions.getAll();
            for (const [kind, select] of fields) {
                select.value = policy[kind];
                select.dataset.access = policy[kind];
            }
            const modes = Object.values(policy);
            const total = (mode: PermissionMode) => modes.filter(value => value === mode).length;
            counts.textContent = total('allow') + ' allowed · ' + total('ask') + ' ask · ' + total('deny') + ' denied';
            status.textContent = '';
        };
        summary.append(counts);
        for (const [action, label] of [['review', 'Change Allow to Ask'], ['deny', 'Deny all']] as const) {
            const button = document.createElement('button');
            button.className = 'theia-button secondary';
            button.type = 'button';
            button.textContent = label;
            button.onclick = () => {
                try {
                    this.permissions.restrict(action);
                    status.textContent = action === 'deny' ? 'All NEXCODE permissions denied. Existing processes may still run.' : 'Previous grants now require review. Denials kept.';
                } catch { sync(); status.textContent = 'Change failed. Check local storage access.'; }
            };
            summary.append(button);
        }
        const list = document.createElement('div');
        list.className = 'nexcode-permissions-list';
        for (const kind of Object.keys(labels) as PermissionKind[]) {
            const row = document.createElement('label');
            row.className = 'nexcode-permission-row';
            const name = document.createElement('span');
            name.textContent = labels[kind];
            const select = document.createElement('select');
            select.setAttribute('aria-label', labels[kind]);
            fields.set(kind, select);
            for (const mode of ['deny', 'ask', 'allow'] as PermissionMode[]) {
                const option = document.createElement('option');
                option.value = mode;
                option.textContent = mode[0].toUpperCase() + mode.slice(1);

                select.append(option);
            }
            this.addEventListener(select, 'change', () => {
                try {
                    if (select.value === 'allow' && !window.confirm('Always allow ' + labels[kind].toLowerCase() + ' for NEXCODE in this workspace?')) {
                        sync();
                        status.textContent = 'No change made.';
                        return;
                    }
                    this.permissions.set(kind, select.value as PermissionMode);
                    status.textContent = labels[kind] + ' saved for this workspace.';
                } catch {
                    select.value = this.permissions.get(kind);
                    status.textContent = 'Permission was not saved. Check local storage access.';
                }
            });
            row.append(name, select);
            list.append(row);
        }
        sync();
        this.toDispose.push(this.permissions.onDidChange(sync));
        content.append(heading, summary, status, note, list);
        this.node.append(content);
    }
}
