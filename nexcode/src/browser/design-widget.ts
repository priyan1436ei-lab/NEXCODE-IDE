import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { PermissionService } from './permission-service';

@injectable()
export class DesignWidget extends BaseWidget {
    static readonly ID = 'nexcode.design';

    constructor(@inject(PermissionService) private readonly permissions: PermissionService) {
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
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        frame.setAttribute('referrerpolicy', 'no-referrer');

        content.append(heading, form, status, frame);
        this.node.append(content);

        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            void this.loadPreview(url.value, frame, status);
        });
    }

    private async loadPreview(previewUrl: string, frame: HTMLIFrameElement, status: HTMLElement): Promise<void> {
        status.textContent = 'Loading preview...';
        try {
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            const parsed = new URL(previewUrl);
            if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
                || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
                throw new Error('Preview URLs must be local loopback HTTP(S) endpoints.');
            }
            frame.src = parsed.toString();
            status.textContent = `Preview loaded: ${parsed.toString()}`;
        } catch (error) {
            frame.removeAttribute('src');
            status.textContent = `Preview blocked: ${error instanceof Error ? error.message : String(error)}`;
        }
    }
}
