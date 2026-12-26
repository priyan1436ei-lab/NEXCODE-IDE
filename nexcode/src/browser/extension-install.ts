import type { PermissionKind, PermissionMode } from './permission-service';

export async function approveExtension(
    entry: string,
    get: (key: PermissionKind) => PermissionMode,
    confirm: (message: string) => Promise<boolean | undefined>
): Promise<void> {
    if (!entry || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(entry)) {
        throw new Error('Invalid extension identifier.');
    }
    const check = (): void => {
        if (get('install') === 'deny' || get('network') === 'deny') {
            throw new Error('Extension installation needs package installation and network permission. Open View → Permissions to review.');
        }
    };
    check();
    const accepted = await confirm('Install ' + entry + '? Extensions and their dependencies can download files and run code with your user privileges. Only continue if you trust the publisher.');
    if (!accepted) throw new Error('Extension installation cancelled.');
    check();
}
