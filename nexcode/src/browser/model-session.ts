import type { StringStorage } from '../common/ai-provider-client';
import type { PermissionService } from './permission-service';

export const selectionEvent = 'nexcode:model-selected';

export function workspaceModels(storage: StringStorage, workspace: string): StringStorage {
    const scoped = (key: string) => key + ':' + encodeURIComponent(workspace || 'no-workspace');
    return {
        getItem: key => storage.getItem(scoped(key)),
        setItem: (key, value) => storage.setItem(scoped(key), value)
    };
}

// Local, user-initiated operations disclose consent next to their buttons.
// Remote requests additionally require a destination-specific decision in Ask mode.
export function checkProviderAccess(permissions: PermissionService, endpoint: string, action: string): void {
    const mode = permissions.get('network');
    if (mode === 'deny') throw new Error('Network access is denied by the Permission Dashboard.');
    const destination = new URL(endpoint);
    if (mode === 'ask' && !['127.0.0.1', 'localhost', '[::1]'].includes(destination.hostname)
        && !window.confirm(action + ' at ' + destination.origin + '? The provider receives the request and any supplied API key.')) {
        throw new Error('Network request cancelled.');
    }
}
