import { Emitter } from '@theia/core/lib/common';
import { inject, injectable } from '@theia/core/shared/inversify';
import { WorkspaceSession } from './workspace-session';
import { PermissionKind, PermissionMode, legacyKey, policyKey, readPolicy, restrictPolicy } from './permission-policy';
export type { PermissionKind, PermissionMode } from './permission-policy';

@injectable()
export class PermissionService {
    private readonly changed = new Emitter<void>();
    readonly onDidChange = this.changed.event;

    constructor(@inject(WorkspaceSession) private readonly session: WorkspaceSession) {
        session.onDidSwitch(() => this.changed.fire());
        // Singleton for this window. Storage events only arrive from other windows.
        window.addEventListener('storage', event => {
            if (event.storageArea === window.localStorage &&
                (event.key === null || event.key === legacyKey || event.key === policyKey(this.session.key))) {
                this.changed.fire();
            }
        });
    }
    get(kind: PermissionKind): PermissionMode {
        return this.getAll()[kind];
    }

    set(kind: PermissionKind, mode: PermissionMode): void {
        const permissions = this.getAll();
        permissions[kind] = mode;
        this.persist(permissions);
    }

    restrict(action: 'review' | 'deny'): void {
        this.persist(restrictPolicy(this.getAll(), action));
    }

    private persist(permissions: Record<PermissionKind, PermissionMode>): void {
        window.localStorage.setItem(policyKey(this.session.key), JSON.stringify(permissions));
        this.changed.fire();
    }

    getAll(): Record<PermissionKind, PermissionMode> {
        // Access to the localStorage getter can itself fail in a restricted window.
        return readPolicy({ getItem: key => window.localStorage.getItem(key) }, this.session.key);
    }
}
