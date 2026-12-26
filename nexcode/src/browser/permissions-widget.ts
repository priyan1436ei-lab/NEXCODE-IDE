import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { PermissionKind, PermissionMode, PermissionService } from './permission-service';

@injectable()
export class PermissionsWidget extends BaseWidget {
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
        const list = document.createElement('div');
        list.className = 'nexcode-permissions-list';
        for (const kind of Object.keys(labels) as PermissionKind[]) {
            const row = document.createElement('label');
            row.className = 'nexcode-permission-row';
            const name = document.createElement('span');
            name.textContent = labels[kind];
            const select = document.createElement('select');
            select.setAttribute('aria-label', labels[kind]);
            for (const mode of ['deny', 'ask', 'allow'] as PermissionMode[]) {
                const option = document.createElement('option');
                option.value = mode;
                option.textContent = mode[0].toUpperCase() + mode.slice(1);
                option.selected = this.permissions.get(kind) === mode;
                select.append(option);
            }
            this.addEventListener(select, 'change', () => {
                try {
                    this.permissions.set(kind, select.value as PermissionMode);
                    note.textContent = labels[kind] + ' saved for this workspace.';
                } catch {
                    select.value = this.permissions.get(kind);
                    note.textContent = 'Permission was not saved. Check local storage access.';
                }
            });
            row.append(name, select);
            list.append(row);
        }
        content.append(heading, note, list);
        this.node.append(content);
    }
}
