import { injectable, inject } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceSession } from './workspace-session';
import { PermissionService } from './permission-service';
import { draftKey, openDrafts, sealDrafts, Draft } from './draft-codec';

@injectable()
export class Recovery implements CommandContribution {
    private panel?: HTMLDialogElement;
    private busy = false;
    constructor(@inject(EditorManager) private editors: EditorManager,
        @inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(FileService) private files: FileService,
        @inject(WorkspaceSession) private session: WorkspaceSession,
        @inject(PermissionService) private permissions: PermissionService) {
        session.onDidSwitch(() => this.panel?.close());
        permissions.onDidChange(() => this.panel?.close());
    }
    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.recovery', label: 'NEXCODE: Encrypted Draft Recovery' }, {
            execute: () => this.show()
        });
    }
    private show(): void {
        if (this.panel?.open) return;
        const epoch = this.session.epoch;
        const workspace = this.session.key;
        const panel = this.panel = document.createElement('dialog');
        panel.className = 'nx-recovery';
        panel.style.cssText = 'width:min(640px,85vw);padding:22px;border:1px solid var(--theia-focusBorder);border-radius:16px;color:var(--theia-foreground);background:var(--theia-editor-background);box-shadow:0 12px 60px #0005';
        const heading = document.createElement('h2');
        heading.textContent = 'Encrypted draft recovery';
        const note = document.createElement('p');
        note.textContent = 'One manual snapshot per folder in your user profile. Includes open text files and unsaved edits (32 files, 1 MiB total). Hidden paths and common secret files are skipped. Keep your passphrase. Recovery opens a read-only copy.';
        const password = document.createElement('input');
        password.type = 'password';
        password.autocomplete = 'off';
        password.className = 'theia-input';
        password.placeholder = 'Passphrase (12+ characters)';
        password.setAttribute('aria-label', 'Recovery passphrase');
        password.style.width = '95%';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const list = document.createElement('select');
        list.setAttribute('aria-label', 'Recovered file');
        list.style.maxWidth = '100%';
        const preview = document.createElement('textarea');
        preview.setAttribute('aria-label', 'Recovered text');
        preview.readOnly = true;
        preview.style.cssText = 'width:98%;height:34vh;font-family:monospace';
        list.hidden = preview.hidden = true;
        const current = () => panel.open && this.session.epoch === epoch && this.permissions.get('workspace-read') === 'allow';
        const run = async (mode: string) => {
            if (this.busy) return;
            const roots = this.workspace.tryGetRoots();
            if (!current() || !workspace || roots.length !== 1 || roots[0].isSymbolicLink) {
                status.textContent = 'Open one non-linked folder with workspace read permission set to Allow.';
                return;
            }
            const secret = password.value;
            if (mode !== 'Delete' && secret.length < 12) { status.textContent = 'Enter at least 12 characters.'; return; }
            password.value = '';
            this.busy = true;
            list.hidden = preview.hidden = true;
            preview.value = '';
            list.replaceChildren();
            list.onchange = null;
            status.textContent = 'Working…';
            try {
                const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(workspace));
                const id = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
                const uri = new URI('user-storage:/user/nexcode-drafts-' + id + '.enc');
                const exists = await this.files.exists(uri);
                if (!current()) return;
                if (mode === 'Save snapshot') {
                    if (exists && !window.confirm('Replace the previous encrypted snapshot for this folder?')) { status.textContent = 'Cancelled.'; return; }
                    const drafts: Draft[] = [];
                    let length = 0;
                    for (const view of this.editors.all) {
                        const path = roots[0].resource.relative(view.editor.uri)?.toString();
                        if (!path || view.isDisposed || /(^|\/)\.|\.(pem|key|p12|pfx|kdbx)$|credentials|secrets?/i.test(path)) continue;
                        const text = (view.editor.document as { getText?: () => string }).getText?.();
                        if (text === undefined) continue;
                        if ((length += text.length) > 1048576 || drafts.length >= 32) throw new Error();
                        drafts.push({ path, text });
                    }
                    if (!drafts.length) { status.textContent = 'Open a supported file in this folder first.'; return; }
                    const body = await sealDrafts(workspace, await draftKey(secret), drafts);
                    if (!current()) return;
                    await this.files.create(uri, body, { overwrite: exists });
                    status.textContent = 'Encrypted snapshot saved (' + drafts.length + ' files).';
                } else if (!exists) status.textContent = 'No snapshot for this folder.';
                else if (mode === 'Delete') {
                    if (!window.confirm('Permanently delete this encrypted snapshot?')) { status.textContent = 'Cancelled.'; return; }
                    await this.files.delete(uri);
                    status.textContent = 'Snapshot deleted.';
                } else {
                    const drafts = await openDrafts(workspace, secret, (await this.files.read(uri)).value);
                    if (!current()) return;
                    list.replaceChildren(...drafts.map((d, i) => new Option(d.path, String(i))));
                    list.onchange = () => { preview.value = drafts[list.selectedIndex].text; };
                    preview.value = drafts[0].text;
                    list.hidden = preview.hidden = false;
                    status.textContent = 'Select a file and copy the text you need. Originals are unchanged.';
                }
            } catch {
                status.textContent = mode === 'Recover' ? 'Could not decrypt. Check the passphrase and snapshot.' : 'Operation failed. Check storage access and snapshot limits.';
            } finally { this.busy = false; }
        };
        panel.append(heading, note, password);
        for (const name of ['Save snapshot', 'Recover', 'Delete', 'Close']) {
            const button = document.createElement('button');
            button.className = 'theia-button';
            button.textContent = name;
            button.onclick = () => name === 'Close' ? panel.close() : void run(name);
            panel.append(button);
        }
        panel.append(status, list, preview);
        panel.onclose = () => {
            password.value = preview.value = '';
            list.onchange = null;
            panel.remove();
            if (this.panel === panel) this.panel = undefined;
        };
        document.body.append(panel);
        panel.showModal();
    }
}
