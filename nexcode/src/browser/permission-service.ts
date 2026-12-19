import { injectable } from '@theia/core/shared/inversify';

export type PermissionKind =
    | 'workspace-read'
    | 'workspace-edit'
    | 'shell'
    | 'network'
    | 'install'
    | 'delete'
    | 'secret'
    | 'deploy';

export type PermissionMode = 'deny' | 'ask' | 'allow';

const STORAGE_KEY = 'nexcode.permissions.v1';

const defaultPermissions: Record<PermissionKind, PermissionMode> = {
    'workspace-read': 'allow',
    'workspace-edit': 'ask',
    shell: 'ask',
    network: 'ask',
    install: 'deny',
    delete: 'deny',
    secret: 'deny',
    deploy: 'deny'
};

@injectable()
export class PermissionService {
    get(kind: PermissionKind): PermissionMode {
        return this.getAll()[kind];
    }

    set(kind: PermissionKind, mode: PermissionMode): void {
        const permissions = this.getAll();
        permissions[kind] = mode;
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(permissions));
    }

    getAll(): Record<PermissionKind, PermissionMode> {
        const result = { ...defaultPermissions };
        try {
            const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Record<PermissionKind, PermissionMode>>;
            for (const kind of Object.keys(result) as PermissionKind[]) {
                if (stored[kind] === 'deny' || stored[kind] === 'ask' || stored[kind] === 'allow') {
                    result[kind] = stored[kind]!;
                }
            }
        } catch {
            window.localStorage.removeItem(STORAGE_KEY);
        }
        return result;
    }
}
