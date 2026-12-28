import { injectable, inject } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, DisposableCollection, MessageService } from '@theia/core/lib/common';
import { UntitledResourceResolver } from '@theia/core/lib/common/resource';
import URI from '@theia/core/lib/common/uri';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceSession } from './workspace-session';
import { PermissionService } from './permission-service';
import { draftKey, openDrafts, sealDrafts, restoreOrder, draftRange, Draft } from './draft-codec';

@injectable()
export class Recovery implements CommandContribution {
    private panel?: HTMLDialogElement;
    private busy = false;
    private auto?: DisposableCollection;
    private pending?: Promise<unknown>;
    constructor(@inject(UntitledResourceResolver) private untitled: UntitledResourceResolver,
        @inject(MessageService) private messages: MessageService,
        @inject(EditorManager) private editors: EditorManager,
        @inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(FileService) private files: FileService,
        @inject(WorkspaceSession) private session: WorkspaceSession,
        @inject(PermissionService) private permissions: PermissionService) {
        const reset = () => {
            this.stop();
            this.panel?.close();
        };
        session.onDidSwitch(() => { reset(); void this.offerRecovery(); });
        void workspace.ready.then(() => this.offerRecovery());
        permissions.onDidChange(reset);
    }
    private offered = -1;
    private async location(workspace: string, automatic: boolean): Promise<URI> {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(workspace));
        const id = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
        return new URI('user-storage:/user/nexcode-drafts-' + id + (automatic ? '-auto.enc' : '.enc'));
    }
    private async versions(uri: URI, current: () => boolean): Promise<{ uri: URI; time: number }[]> {
        const entries: { uri: URI; time: number }[] = [];
        for (let i = 0; i < 8 && current(); i++) {
            const file = new URI(uri.toString() + '.' + i);
            if (!await this.files.exists(file) || !current()) continue;
            entries.push({ uri: file, time: (await this.files.resolve(file)).mtime ?? 0 });
        }
        return entries.sort((a, b) => b.time - a.time);
    }

    private async offerRecovery(): Promise<void> {
        const epoch = this.session.epoch;
        const eligible = () => this.session.epoch === epoch && this.permissions.get('workspace-read') === 'allow';
        if (!eligible() || this.offered === epoch || this.workspace.tryGetRoots().length !== 1) return;
        try {
            const uri = await this.location(this.session.key, true);
            if (!eligible() || this.offered === epoch || this.auto) return;
            const latest = await this.files.exists(uri);
            if (latest === false && !(await this.versions(uri, eligible)).length) return;
            if (!eligible() || this.offered === epoch || this.auto) return;
            this.offered = epoch;
            const answer = await this.messages.info(latest ? 'An encrypted automatic snapshot is available for this folder.' : 'An older encrypted draft is available. Choose History to review it.', 'Review snapshot');
            if (answer === 'Review snapshot' && eligible()) this.show();
        } catch { /* Storage may still be starting. The palette command remains available. */ }
    }
    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand({ id: 'nexcode.recovery', label: 'NEXCODE: Encrypted Draft Recovery' }, {
            execute: () => this.show()
        });
    }
    private capture(root: URI): Draft[] {
        const drafts: Draft[] = [];
        const focused = this.editors.currentEditor;
        const captured = new Set<string>();
        let length = 0;
        for (const view of this.editors.all) {
            const path = root.relative(view.editor.uri)?.toString();
            if (view.editor.uri.scheme !== 'file' || !path || view.isDisposed || /(^|\/)\.|\.(pem|key|p12|pfx|kdbx)$|credentials|secrets?/i.test(path)) continue;
            // Split views share the document. Prefer the focused view's selection.
            if (captured.has(path) || (focused && !focused.isDisposed && focused !== view &&
                focused.editor.document === view.editor.document)) continue;
            captured.add(path);
            const text = (view.editor.document as { getText?: () => string }).getText?.();
            if (text === undefined) continue;
            if ((length += text.length) > 1048576 || drafts.length >= 32) throw new Error();
            drafts.push({
                path, text, active: view === focused,
                selection: draftRange(view.editor.selection as unknown as Draft['selection'])
            });
        }
        return drafts;
    }

    private stop(): void {
        this.auto?.dispose();
        this.auto = undefined;
    }

    private watch(uri: URI, key: Awaited<ReturnType<typeof draftKey>>, root: URI, workspace: string): void {
        this.stop();
        const events = this.auto = new DisposableCollection();
        let timer: number | undefined;
        const active = () => this.auto === events && this.session.key === workspace &&
            this.permissions.get('workspace-read') === 'allow';
        const save = async () => {
            timer = undefined;
            if (!active()) return;
            if (this.pending) { schedule(); return; }
            try {
                const drafts = this.capture(root);
                if (!drafts.length) return;
                this.pending = (async () => {
                    const body = await sealDrafts('auto:' + workspace, key, drafts);
                    if (!active()) return;
                    await this.files.create(uri, body, { overwrite: true });
                    if (!active()) return;
                    const slot = Math.floor(Date.now() / 60000) % 8;
                    await this.files.create(new URI(uri.toString() + '.' + slot), body, { overwrite: true });
                })();
                await this.pending;
            } catch {
                if (active()) {
                    this.stop();
                    void this.messages.error('Automatic recovery stopped. Check storage and snapshot limits.');
                }
            } finally { this.pending = undefined; }
        };
        const schedule = () => {
            if (active() && timer === undefined) timer = window.setTimeout(() => void save(), 1500);
        };
        events.push({ dispose: () => window.clearTimeout(timer) });
        const attach = (view: import('@theia/editor/lib/browser/editor-widget').EditorWidget) => {
            if (!root.relative(view.editor.uri)) return;
            const listener = view.editor.onDocumentContentChanged(schedule);
            const release = () => { listener.dispose(); unregister.dispose(); schedule(); };
            view.disposed.connect(release);
            const unregister = events.push({ dispose: () => {
                view.disposed.disconnect(release);
                listener.dispose();
            } });
        };
        this.editors.all.forEach(attach);
        events.push(this.editors.onCreated(view => { attach(view); schedule(); }));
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
        note.textContent = 'Manual and automatic snapshots are separate. Auto retains up to eight encrypted minute slots and updates 1.5 s after edits until restart, project or permission change. Includes open text files, edits, selections and active tab (32 files, 1 MiB total). Hidden paths and common secret files are skipped. Keep your passphrase. Recover to preview, then reopen copies as untitled tabs.';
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
        const single = document.createElement('button');
        single.className = 'theia-button';
        single.textContent = 'Restore selected file';
        single.hidden = true;
        const restore = document.createElement('button');
        restore.className = 'theia-button';
        restore.textContent = 'Restore as new tabs';
        restore.hidden = true;
        const run = async (mode: string) => {
            if (this.busy) return;
            const roots = this.workspace.tryGetRoots();
            if (!current() || !workspace || roots.length !== 1 || roots[0].isSymbolicLink) {
                status.textContent = 'Open one non-linked folder with workspace read permission set to Allow.';
                return;
            }
            if (mode === 'Stop auto') {
                this.stop();
                toggle.textContent = 'Enable auto';
                status.textContent = 'Automatic recovery stopped. Snapshot retained.';
                return;
            }
            const automatic = mode.endsWith('auto') || mode === 'History';
            const saving = mode === 'Save snapshot' || mode === 'Enable auto';
            const deleting = mode.startsWith('Delete');
            const secret = password.value;
            if (!deleting && secret.length < 12) { status.textContent = 'Enter at least 12 characters.'; return; }
            password.value = '';
            this.busy = true;
            single.hidden = restore.hidden = list.hidden = preview.hidden = true;
            single.onclick = restore.onclick = null;
            preview.value = '';
            list.replaceChildren();
            list.onchange = null;
            status.textContent = 'Working…';
            try {
                let uri = await this.location(workspace, automatic);
                if (mode === 'History') {
                    const history = document.createElement('select');
                    history.setAttribute('aria-label', 'Encrypted local history');
                    for (const version of await this.versions(uri, current)) {
                        history.add(new Option(new Date(version.time).toLocaleString(), version.uri.toString()));
                    }
                    if (!history.length || !current()) { status.textContent = 'No automatic history yet.'; return; }
                    const use = document.createElement('button');
                    use.className = 'theia-button';
                    use.textContent = 'Open history version';
                    const cancel = document.createElement('button');
                    cancel.className = 'theia-button';
                    cancel.textContent = 'Cancel history';
                    const selected = await new Promise<string>(resolve => {
                        cancel.onclick = () => resolve('');
                        use.onclick = () => resolve(history.value);
                        panel.addEventListener('close', () => resolve(''), { once: true });
                        panel.append(history, use, cancel);
                    });
                    history.remove();
                    use.remove();
                    cancel.remove();
                    if (!current()) return;
                    if (!selected) { status.textContent = 'Cancelled.'; return; }
                    uri = new URI(selected);
                }
                const context = automatic ? 'auto:' + workspace : workspace;
                if (automatic && this.pending) await this.pending;
                const exists = await this.files.exists(uri);
                if (!current()) return;
                if (saving) {
                    if (exists && !window.confirm('Replace the previous encrypted snapshot for this folder?')) { status.textContent = 'Cancelled.'; return; }
                    const drafts = this.capture(roots[0].resource);
                    if (!drafts.length) { status.textContent = 'Open a supported file in this folder first.'; return; }
                    const key = await draftKey(secret);
                    const body = await sealDrafts(context, key, drafts);
                    if (!current()) return;
                    await this.files.create(uri, body, { overwrite: exists });
                    if (!current()) return;
                    if (automatic) {
                        this.watch(uri, key, roots[0].resource, workspace);
                        toggle.textContent = 'Stop auto';
                        status.textContent = 'Automatic recovery enabled for this session.';
                        return;
                    }
                    status.textContent = 'Encrypted snapshot saved (' + drafts.length + ' files).';
                } else if (deleting) {
                    if (automatic && this.auto) { status.textContent = 'Stop auto before deleting its snapshot.'; return; }
                    const entries = automatic ? await this.versions(uri, current) : [];
                    if (!current()) return;
                    if (!exists && !entries.length) { status.textContent = 'No snapshot for this folder.'; return; }
                    const question = automatic ? 'Permanently delete the automatic snapshot and all its history for this folder?'
                        : 'Permanently delete this encrypted snapshot?';
                    if (!window.confirm(question)) { status.textContent = 'Cancelled.'; return; }
                    // Delete the current copy last so a failed cleanup can be retried.
                    for (const entry of entries) {
                        if (!current()) return;
                        await this.files.delete(entry.uri);
                    }
                    if (exists && current()) await this.files.delete(uri);
                    status.textContent = 'Snapshot deleted.';
                } else if (!exists) {
                    status.textContent = automatic ? 'Snapshot unavailable. Try History for an earlier copy.' : 'No snapshot for this folder.';
                } else {
                    const drafts = await openDrafts(context, secret, (await this.files.read(uri)).value);
                    if (!current()) return;
                    list.replaceChildren(...drafts.map((d, i) => new Option(d.path, String(i))));
                    list.onchange = () => { preview.value = drafts[list.selectedIndex].text; };
                    list.selectedIndex = Math.max(0, drafts.findIndex(d => d.active));
                    preview.value = drafts[list.selectedIndex].text;
                    single.hidden = restore.hidden = list.hidden = preview.hidden = false;
                    const reopen = async (copies: Draft[]) => {
                        if (this.busy || !current()) return;
                        this.busy = true;
                        try {
                            for (const draft of restoreOrder(copies)) {
                                if (!current()) return;
                                const suffix = draft.path.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '.txt';
                                const resource = await this.untitled.createUntitledResource(draft.text, suffix);
                                if (!current()) { resource.dispose(); return; }
                                await this.editors.open(resource.uri, { preview: false, selection: draft.selection });
                            }
                            panel.close();
                        } catch { status.textContent = 'Some tabs could not be opened. The backup is unchanged.'; }
                        finally { this.busy = false; }
                    };
                    restore.onclick = () => void reopen(drafts);
                    single.onclick = () => { if (list.selectedIndex >= 0) void reopen([drafts[list.selectedIndex]]); };
                    status.textContent = 'Select a file and copy the text you need. Originals are unchanged.';
                }
            } catch {
                status.textContent = mode === 'Recover auto' ? 'Could not read the automatic copy. Check the passphrase or try History.'
                    : !saving && !deleting ? 'Could not decrypt. Check the passphrase and snapshot.' : 'Operation failed. Check storage access and snapshot limits.';
            } finally { this.busy = false; }
        };
        panel.append(heading, note, password);
        const toggle = document.createElement('button');
        toggle.className = 'theia-button';
        toggle.textContent = this.auto ? 'Stop auto' : 'Enable auto';
        toggle.onclick = () => void run(this.auto ? 'Stop auto' : 'Enable auto');
        panel.append(toggle);
        for (const name of ['Save snapshot', 'Recover', 'Delete', 'Recover auto', 'History', 'Delete auto', 'Close']) {
            const button = document.createElement('button');
            button.className = 'theia-button';
            button.textContent = name;
            button.onclick = () => name === 'Close' ? panel.close() : void run(name);
            panel.append(button);
        }
        panel.append(status, list, preview, single, restore);
        panel.onclose = () => {
            password.value = preview.value = '';
            list.onchange = null;
            single.onclick = restore.onclick = null;
            panel.remove();
            if (this.panel === panel) this.panel = undefined;
        };
        document.body.append(panel);
        panel.showModal();
        password.focus();
    }
}
