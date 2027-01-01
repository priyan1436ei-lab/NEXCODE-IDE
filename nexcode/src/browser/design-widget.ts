import { StudioWidget } from './studio-widget';
import { SecurityService } from '../common/security-service';
import { enforceNetworkMode } from '../common/managed-network';
import { inject, injectable } from '@theia/core/shared/inversify';
import { PermissionService } from './permission-service';
import { parsePreviewSelection } from './design-inspection';

@injectable()
export class DesignWidget extends StudioWidget {
    static readonly ID = 'nexcode.design';

    private generation = 0;
    constructor(@inject(SecurityService) private readonly securityService: SecurityService,
        @inject(PermissionService) private readonly permissions: PermissionService) {
        super();
        this.id = DesignWidget.ID;
        this.title.label = 'Design';
        this.title.caption = 'Preview and inspect local application UI';
        this.title.iconClass = 'codicon codicon-preview';
        this.addClass('nexcode-design-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-design-content';
        const heading = document.createElement('h2');
        heading.textContent = 'Design Studio';
        const form = document.createElement('form');
        form.className = 'nexcode-design-form';
        const url = document.createElement('input');
        url.type = 'url';
        url.value = 'http://127.0.0.1:3000';
        url.setAttribute('aria-label', 'Preview URL');
        const load = document.createElement('button');
        load.className = 'theia-button';
        load.type = 'submit';
        load.textContent = 'Load Preview';
        form.append(url, load);

        const status = document.createElement('p');
        status.className = 'nexcode-design-status';
        status.setAttribute('role', 'status');
        const frame = document.createElement('iframe');
        frame.className = 'nexcode-design-frame';
        frame.title = 'Local application preview';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('referrerpolicy', 'no-referrer');

        const selection = document.createElement('section');
        selection.className = 'nexcode-design-selection';
        selection.setAttribute('aria-live', 'polite');
        const selectHeading = document.createElement('h3');
        selectHeading.textContent = 'Component inspector';
        const selected = document.createElement('p');
        selected.textContent = 'No component selected. Connect the opt-in NEXCODE preview bridge in your local app.';
        selection.append(selectHeading, selected);
        const listener = (event: MessageEvent): void => {
            // Sandboxed preview is opaque. Do not accept messages from other frames.
            if (event.source !== frame.contentWindow || event.origin !== 'null' || !frame.hasAttribute('src')) {
                return;
            }
            const item = parsePreviewSelection(event.data);
            if (item) {
                selected.textContent = item.tag + ': ' + item.label
                    + (item.sourceHint ? ' — unverified source hint: ' + item.sourceHint : '');
            }
        };
        window.addEventListener('message', listener);
        this.toDispose.push({ dispose: () => window.removeEventListener('message', listener) });
        const note = document.createElement('p');
        note.textContent = 'Preview runs with an opaque origin. Only use trusted local applications; preview pages may make their own network requests.';
        const size = document.createElement('select');
        size.setAttribute('aria-label', 'Preview width');
        for (const width of ['Auto', '390', '768', '1280']) size.add(new Option(width === 'Auto' ? width : width + ' px', width));
        size.onchange = () => { frame.style.width = size.value === 'Auto' ? '100%' : size.value + 'px'; };
        const stop = document.createElement('button');
        stop.className = 'theia-button';
        stop.textContent = 'Stop preview';
        const empty = document.createElement('div');
        empty.className = 'nx-preview-empty';
        empty.textContent = 'Start your local app, enter its localhost URL above, then choose Load Preview.';
        const viewport = document.createElement('div');
        viewport.style.overflow = 'auto';
        frame.style.transform = 'translateZ(0)';
        const active = (enabled: boolean) => {
            empty.hidden = enabled;
            viewport.replaceChildren(enabled ? frame : empty);
            stop.disabled = size.disabled = !enabled;
            selection.hidden = !enabled;
        };
        active(false);
        const clear = () => {
            active(false);
            this.generation++;
            frame.removeAttribute('src');
            selected.textContent = '';
            status.textContent = 'Preview stopped.';
        };
        stop.onclick = clear;
        this.toDispose.push(this.permissions.onDidChange(() => { if (this.permissions.get('network') === 'deny') clear(); }));
        const controls = document.createElement('div');
        controls.className = 'nx-preview-controls';
        controls.append(size, stop);
        content.append(heading, form, controls, status, note, viewport, selection);
        this.node.append(content);

        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            selected.textContent = 'Waiting for a component selection from the preview bridge.';
            active(false);
            void this.loadPreview(url.value, frame, status, active);
        });
    }

    private async loadPreview(previewUrl: string, frame: HTMLIFrameElement, status: HTMLElement, active: (enabled: boolean) => void): Promise<void> {
        const generation = ++this.generation;
        frame.removeAttribute('src');
        status.textContent = 'Loading preview...';
        try {
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            const parsed = new URL(previewUrl);
            if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
                || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
                || parsed.username || parsed.password || parsed.origin === window.location.origin) {
                throw new Error('Preview URLs must be local loopback HTTP(S) endpoints.');
            }
            const mode = await this.securityService.managedNetworkMode();
            if (this.isDisposed || generation !== this.generation) return;
            enforceNetworkMode(mode, parsed.toString());
            // Finalize the header before showing the frame. A load-time text wrap
            // can move a small target between pointer down and pointer up.
            status.textContent = 'Preview requested: ' + parsed.origin +
                ' · Blank page? Check your server port and whether the app allows embedding.';
            frame.src = parsed.toString();
            active(true);
        } catch (error) {
            if (this.isDisposed || generation !== this.generation) return;
            frame.removeAttribute('src');
            status.textContent = `Preview blocked: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}
