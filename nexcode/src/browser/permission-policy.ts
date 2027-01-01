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

export const legacyKey = 'nexcode.permissions.v1';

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

// Bulk changes may only reduce access. Existing denials survive both actions.
export function restrictPolicy(current: typeof defaultPermissions, action: 'review' | 'deny'): typeof defaultPermissions {
    const next = { ...current };
    for (const kind of Object.keys(defaultPermissions) as PermissionKind[]) {
        if (action === 'deny') next[kind] = 'deny';
        else if (current[kind] === 'allow') next[kind] = 'ask';
    }
    return next;
}

export function policyKey(workspace: string): string {
    return 'nexcode.permissions.v2:' + encodeURIComponent(workspace || 'no-workspace');
}

export function readPolicy(storage: Pick<Storage, 'getItem'>, workspace: string): Record<PermissionKind, PermissionMode> {
    const result = { ...defaultPermissions };
    const kinds = Object.keys(result) as PermissionKind[];
    try {
        const local = storage.getItem(policyKey(workspace));
        const values = JSON.parse(local ?? storage.getItem(legacyKey) ?? '{}');
        if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Invalid policy.');
        for (const kind of kinds) {
            const mode = values[kind];
            if (mode === 'deny' || mode === 'ask' || mode === 'allow') {
                // Inherit only restrictions from old global preferences.
                if (local !== null || mode === 'deny' || (mode === 'ask' && result[kind] === 'allow')) result[kind] = mode;
            } else if (mode !== undefined) result[kind] = 'deny';
        }
    } catch {
        for (const kind of kinds) result[kind] = 'deny';
    }
    return result;
}
