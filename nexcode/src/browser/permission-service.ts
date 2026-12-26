import { Emitter } from '@theia/core/lib/common';
import { inject, injectable } from '@theia/core/shared/inversify';
import { WorkspaceSession } from './workspace-session';
import { PermissionKind, PermissionMode, policyKey, readPolicy } from './permission-policy';
export type { PermissionKind, PermissionMode } from './permission-policy';

@injectable()
export class PermissionService {
    private readonly changed = new Emitter<void>();
    readonly onDidChange = this.changed.event;

    constructor(@inject(WorkspaceSession) private readonly session: WorkspaceSession) {}
    get(kind: PermissionKind): PermissionMode {
        return this.getAll()[kind];
    }

    set(kind: PermissionKind, mode: PermissionMode): void {
        const permissions = this.getAll();
        permissions[kind] = mode;
        window.localStorage.setItem(policyKey(this.session.key), JSON.stringify(permissions));
        this.changed.fire();
    }

    getAll(): Record<PermissionKind, PermissionMode> {
        return readPolicy(window.localStorage, this.session.key);
    }
}
