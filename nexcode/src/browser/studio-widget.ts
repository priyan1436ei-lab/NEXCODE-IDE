import { BaseWidget, Message } from '@theia/core/lib/browser';

// Give the shell a stable focus target even while a panel loads its controls.
// Preserve the selection if a user is already typing in this panel.
export abstract class StudioWidget extends BaseWidget {
    protected override onActivateRequest(message: Message): void {
        super.onActivateRequest(message);
        if (this.isDisposed || this.node.contains(document.activeElement)) return;
        this.node.tabIndex = -1;
        this.node.focus({ preventScroll: true });
    }
}
