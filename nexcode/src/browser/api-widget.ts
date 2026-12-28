import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { enforceNetworkMode } from '../common/managed-network';
import { SecurityService } from '../common/security-service';
import { WorkspaceSession } from './workspace-session';
import { validateApiRequest, readBoundedResponse } from './api-policy';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser/widgets/widget';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { PermissionService } from './permission-service';

type ApiMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

interface SavedApiRequest {
    name: string;
    method: ApiMethod;
    url: string;
}

const apiMethods: readonly ApiMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

function isApiMethod(value: string): value is ApiMethod {
    return apiMethods.some(method => method === value);
}

@injectable()
export class ApiWidget extends BaseWidget {
    static readonly ID = 'nexcode.api';
    private activeRequest?: AbortController;
    private revision = 0;

    constructor(
        @inject(KeyStoreService) private readonly credentialStore: KeyStoreService,
        @inject(SecurityService) private readonly securityService: SecurityService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService
    ) {
        super();
        this.id = ApiWidget.ID;
        this.toDispose.push({ dispose: () => this.activeRequest?.abort() });
        this.title.label = 'API';
        this.title.caption = 'Create and test HTTP requests';
        this.title.iconClass = 'codicon codicon-radio-tower';
        this.addClass('nexcode-api-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-api-content';

        const heading = document.createElement('h2');
        heading.textContent = 'API Request';

        const form = document.createElement('form');
        form.className = 'nexcode-api-form';

        const requestRow = document.createElement('div');
        requestRow.className = 'nexcode-api-request-row';

        const method = document.createElement('select');
        method.className = 'nexcode-api-method';
        method.setAttribute('aria-label', 'HTTP method');
        for (const value of ['GET', 'POST', 'PUT', 'DELETE', 'PATCH']) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            method.append(option);
        }

        const url = document.createElement('input');
        url.className = 'nexcode-api-url';
        url.type = 'url';
        url.placeholder = 'http://127.0.0.1:3000/api';
        url.setAttribute('aria-label', 'Request URL');

        const send = document.createElement('button');
        send.className = 'theia-button nexcode-api-send';
        send.type = 'submit';
        send.textContent = 'Send';
        const cancel = document.createElement('button');
        cancel.className = 'theia-button nexcode-api-cancel';
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        cancel.disabled = true;
        requestRow.append(method, url, send, cancel);

        const headers = document.createElement('textarea');
        headers.className = 'nexcode-api-headers';
        headers.placeholder = 'Headers JSON\n{"Accept":"application/json"}';
        headers.setAttribute('aria-label', 'Request headers JSON');
        headers.rows = 4;

        const body = document.createElement('textarea');
        body.className = 'nexcode-api-body';
        body.placeholder = 'Request body';
        body.setAttribute('aria-label', 'Request body');
        body.rows = 8;

        const collection = document.createElement('section');
        collection.className = 'nexcode-api-collection';
        const collectionHeading = document.createElement('h3');
        collectionHeading.textContent = 'Saved Requests';
        const collectionNote = document.createElement('p');
        collectionNote.textContent = 'Saved per workspace in this app profile. Only method and URL path are stored; query, headers, and body are omitted.';
        const requestName = document.createElement('input');
        requestName.className = 'nexcode-api-request-name';
        requestName.type = 'text';
        requestName.maxLength = 80;
        requestName.placeholder = 'Request name';
        requestName.setAttribute('aria-label', 'Saved request name');
        const savedRequests = document.createElement('select');
        savedRequests.className = 'nexcode-api-saved-requests';
        savedRequests.setAttribute('aria-label', 'Saved API requests');
        const collectionActions = document.createElement('div');
        collectionActions.className = 'nexcode-api-collection-actions';
        const refreshRequests = document.createElement('button');
        refreshRequests.className = 'theia-button';
        refreshRequests.type = 'button';
        refreshRequests.textContent = 'Refresh Saved Requests';
        const saveRequest = document.createElement('button');
        saveRequest.className = 'theia-button';
        saveRequest.type = 'button';
        saveRequest.textContent = 'Save Request';
        const loadRequest = document.createElement('button');
        loadRequest.className = 'theia-button';
        loadRequest.type = 'button';
        loadRequest.textContent = 'Load Request';
        const deleteRequest = document.createElement('button');
        deleteRequest.className = 'theia-button';
        deleteRequest.type = 'button';
        deleteRequest.textContent = 'Delete Request';
        collectionActions.append(refreshRequests, saveRequest, loadRequest, deleteRequest);
        const collectionStatus = document.createElement('p');
        collectionStatus.className = 'nexcode-api-collection-status';
        collectionStatus.setAttribute('role', 'status');
        collection.append(collectionHeading, collectionNote, requestName, savedRequests, collectionActions, collectionStatus);

        const responseStatus = document.createElement('p');
        responseStatus.className = 'nexcode-api-response-status';
        responseStatus.setAttribute('role', 'status');

        const responseHeaders = document.createElement('pre');
        responseHeaders.className = 'nexcode-api-response-headers';

        const responseBody = document.createElement('pre');
        responseBody.className = 'nexcode-api-response-body';

        const notice = document.createElement('small');
        notice.textContent = 'In Ask mode, Send authorizes one local request. Remote destinations require confirmation.';
        const vault = document.createElement('details');
        const title = document.createElement('summary');
        title.textContent = 'HTTPS bearer credentials';
        const token = document.createElement('input');
        token.type = 'password';
        token.autocomplete = 'off';
        token.setAttribute('aria-label', 'New bearer token');
        token.placeholder = 'New bearer token';
        const use = document.createElement('input');
        use.type = 'checkbox';
        const label = document.createElement('label');
        label.append(use, ' Use saved token for one request');
        const reset = () => { token.value = ''; use.checked = false; };
        const invalidate = () => {
            this.revision++;
            this.activeRequest?.abort();
            this.activeRequest = undefined;
            responseBody.textContent = responseHeaders.textContent = responseStatus.textContent = '';
            send.disabled = false;
            cancel.disabled = true;
        };
        for (const field of [method, url, headers, body]) this.addEventListener(field, 'input', invalidate);
        this.addEventListener(method, 'change', invalidate);
        this.addEventListener(loadRequest, 'click', invalidate);
        this.addEventListener(url, 'input', reset);
        this.addEventListener(loadRequest, 'click', reset);
        this.toDispose.push(this.permissions.onDidChange(() => {
            reset();
            invalidate();
        }));
        vault.append(title, token);
        for (const action of ['Save token', 'Delete token']) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'theia-button';
            button.textContent = action;
            button.onclick = async () => {
                try {
                    const address = new URL(url.value);
                    const account = await this.credentialAccount(address);
                    if (url.value !== address.href && new URL(url.value).href !== address.href) return;
                    if (!window.confirm(action + ' for ' + address.origin + ' in this workspace?')) return;
                    if (action === 'Save token') {
                        if (!token.value.trim() || token.value.length > 2000) throw new Error();
                        await this.credentialStore.setPassword('NEXCODE.API', account, token.value.trim());
                        responseStatus.textContent = 'Saved with Theia credential service. Without an OS vault this lasts only for this session.';
                    } else {
                        responseStatus.textContent = await this.credentialStore.deletePassword('NEXCODE.API', account) ? 'Token removed.' : 'Token not found.';
                    }
                } catch { responseStatus.textContent = 'Check HTTPS URL, token, credential service and Secret access permission.'; }
                finally { reset(); }
            };
            vault.append(button);
        }
        vault.append(label);
        form.append(requestRow, vault, headers, body, notice);
        content.append(heading, form, collection, responseStatus, responseHeaders, responseBody);
        this.node.append(content);

        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            const withToken = use.checked;
            reset();
            void this.session.track('API request', () => this.sendRequest(method.value, url.value, headers.value, body.value,
                responseStatus, responseHeaders, responseBody, send, cancel, withToken));
        });
        this.addEventListener(cancel, 'click', () => this.activeRequest?.abort());
        this.addEventListener(refreshRequests, 'click', () => {
            void this.refreshSavedRequests(savedRequests, collectionStatus);
        });
        this.addEventListener(saveRequest, 'click', () => {
            void this.saveRequest(method, url, requestName, savedRequests, collectionStatus);
        });
        this.addEventListener(loadRequest, 'click', () => {
            void this.loadRequest(savedRequests, method, url, headers, body, collectionStatus);
        });
        this.addEventListener(deleteRequest, 'click', () => {
            void this.deleteRequest(savedRequests, collectionStatus);
        });
    }

    private async saveRequest(
        method: HTMLSelectElement,
        url: HTMLInputElement,
        name: HTMLInputElement,
        select: HTMLSelectElement,
        status: HTMLElement
    ): Promise<void> {
        try {
            const requestName = name.value.trim();
            if (!requestName || requestName.length > 80) {
                throw new Error('Enter a request name between 1 and 80 characters.');
            }
            if (!isApiMethod(method.value)) {
                throw new Error('Choose a supported HTTP method.');
            }
            const parsedUrl = new URL(url.value);
            if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || parsedUrl.username || parsedUrl.password) {
                throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
            }
            parsedUrl.search = '';
            parsedUrl.hash = '';
            const key = await this.collectionStorageKey();
            const requests = this.readSavedRequests(window.localStorage.getItem(key));
            const existingIndex = requests.findIndex(request => request.name.toLowerCase() === requestName.toLowerCase());
            if (existingIndex >= 0 && !window.confirm(`Replace saved request "${requests[existingIndex].name}"?`)) {
                status.textContent = 'Save cancelled.';
                return;
            }
            const savedRequest: SavedApiRequest = {
                name: requestName,
                method: method.value,
                url: parsedUrl.toString()
            };
            if (existingIndex >= 0) {
                requests[existingIndex] = savedRequest;
            } else {
                if (requests.length >= 50) {
                    throw new Error('The saved request collection is limited to 50 entries.');
                }
                requests.push(savedRequest);
            }
            window.localStorage.setItem(key, JSON.stringify(requests));
            this.renderSavedRequests(select, requests, requestName);
            status.textContent = 'Saved method and URL path. Query, headers, and body were not saved.';
        } catch (error) {
            status.textContent = `Could not save request: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async loadRequest(
        select: HTMLSelectElement,
        method: HTMLSelectElement,
        url: HTMLInputElement,
        headers: HTMLTextAreaElement,
        body: HTMLTextAreaElement,
        status: HTMLElement
    ): Promise<void> {
        try {
            const revision = this.revision;
            const name = select.value;
            const key = await this.collectionStorageKey();
            if (this.isDisposed || revision !== this.revision || name !== select.value) return;
            const requests = this.readSavedRequests(window.localStorage.getItem(key));
            const savedRequest = requests.find(request => request.name === name);
            if (!savedRequest) {
                throw new Error('Select a saved request first.');
            }
            method.value = savedRequest.method;
            url.value = savedRequest.url;
            headers.value = '';
            body.value = '';
            status.textContent = 'Loaded method and URL path. Add any required query, headers, and body before sending.';
        } catch (error) {
            status.textContent = `Could not load request: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async refreshSavedRequests(select: HTMLSelectElement, status: HTMLElement): Promise<void> {
        try {
            const key = await this.collectionStorageKey();
            const requests = this.readSavedRequests(window.localStorage.getItem(key));
            this.renderSavedRequests(select, requests);
            status.textContent = requests.length === 0 ? 'No saved requests for this workspace.' : `Loaded ${requests.length} saved requests.`;
        } catch (error) {
            status.textContent = `Could not refresh saved requests: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async deleteRequest(select: HTMLSelectElement, status: HTMLElement): Promise<void> {
        try {
            const key = await this.collectionStorageKey();
            const requests = this.readSavedRequests(window.localStorage.getItem(key));
            const savedRequest = requests.find(request => request.name === select.value);
            if (!savedRequest) {
                throw new Error('Select a saved request first.');
            }
            if (!window.confirm(`Delete saved request "${savedRequest.name}"?`)) {
                status.textContent = 'Delete cancelled.';
                return;
            }
            const remaining = requests.filter(request => request.name !== savedRequest.name);
            window.localStorage.setItem(key, JSON.stringify(remaining));
            this.renderSavedRequests(select, remaining);
            status.textContent = `Deleted "${savedRequest.name}".`;
        } catch (error) {
            status.textContent = `Could not delete request: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async collectionStorageKey(): Promise<string> {
        await this.workspaceService.ready;
        const roots = await this.workspaceService.roots;
        if (this.isDisposed || roots.length !== 1) {
            throw new Error('Open exactly one workspace folder before saving API requests.');
        }
        return `nexcode.api.requests.v1:${encodeURIComponent(roots[0].resource.path.fsPath())}`;
    }

    private readSavedRequests(raw: string | null): SavedApiRequest[] {
        if (raw === null) {
            return [];
        }
        let value: unknown;
        try {
            value = JSON.parse(raw);
        } catch (error) {
            if (error instanceof SyntaxError) {
                throw new Error('The saved request collection contains invalid JSON.');
            }
            throw error;
        }
        if (!Array.isArray(value) || value.length > 50) {
            throw new Error('The saved request collection has an invalid shape or exceeds 50 entries.');
        }
        const requests: SavedApiRequest[] = [];
        for (const entry of value) {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                throw new Error('The saved request collection contains an invalid entry.');
            }
            const record = entry as Record<string, unknown>;
            if (typeof record.name !== 'string' || !record.name.trim() || record.name.length > 80
                || typeof record.method !== 'string' || !isApiMethod(record.method)
                || typeof record.url !== 'string'
                || Object.keys(record).some(key => !['name', 'method', 'url'].includes(key))) {
                throw new Error('The saved request collection contains an invalid entry.');
            }
            const parsedUrl = new URL(record.url);
            if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:')
                || parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
                throw new Error('The saved request collection contains an unsafe URL.');
            }
            const request = { name: record.name, method: record.method, url: parsedUrl.toString() };
            if (requests.some(existing => existing.name.toLowerCase() === request.name.toLowerCase())) {
                throw new Error('The saved request collection contains duplicate names.');
            }
            requests.push(request);
        }
        return requests;
    }

    private renderSavedRequests(select: HTMLSelectElement, requests: SavedApiRequest[], selectedName?: string): void {
        select.replaceChildren();
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Select saved request';
        select.append(placeholder);
        for (const request of requests) {
            const option = document.createElement('option');
            option.value = request.name;
            option.textContent = `${request.name} (${request.method})`;
            select.append(option);
        }
        if (selectedName) {
            select.value = selectedName;
        }
    }

    private async credentialAccount(address: URL): Promise<string> {
        if (!this.session.key || address.protocol !== 'https:' || address.username || address.password) throw new Error('Use HTTPS without embedded credentials.');
        const epoch = this.session.epoch;
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([this.session.key, address.origin])));
        if (this.isDisposed || epoch !== this.session.epoch || this.permissions.get('secret') === 'deny') throw new Error('Secret access denied.');
        return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    }

    private async sendRequest(
        method: string,
        url: string,
        headersJson: string,
        body: string,
        responseStatus: HTMLElement,
        responseHeaders: HTMLElement,
        responseBody: HTMLElement,
        send: HTMLButtonElement,
        cancel: HTMLButtonElement,
        withToken: boolean
    ): Promise<void> {
        if (this.activeRequest) {
            return;
        }
        this.revision++;
        const controller = new AbortController();
        this.activeRequest = controller;
        let timedOut = false;
        const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 30000);
        send.disabled = true;
        cancel.disabled = false;
        responseStatus.textContent = 'Sending request...';
        responseHeaders.textContent = '';
        responseBody.textContent = '';

        try {
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }

            let headers: Record<string, string> = {};
            if (headersJson.trim()) {
                const parsed = JSON.parse(headersJson);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('Headers must be a JSON object.');
                }
                headers = Object.fromEntries(Object.entries(parsed).map(([name, value]) => [name, String(value)]));
            }

            const parsedUrl = validateApiRequest(url, headers);
            enforceNetworkMode(await this.securityService.managedNetworkMode(), parsedUrl.toString());
            if (this.isDisposed) return;
            controller.signal.throwIfAborted();
            if (this.permissions.get('network') === 'deny') throw new Error('Network access is denied by the Permission Dashboard.');
            if (this.permissions.get('network') === 'ask' && !['127.0.0.1', 'localhost', '[::1]'].includes(parsedUrl.hostname)
                && !window.confirm('Send ' + method + ' to ' + parsedUrl.origin + ' including configured headers and body?')) {
                responseStatus.textContent = 'Request cancelled.';
                return;
            }
            if (withToken) {
                if (Object.keys(headers).some(h => h.trim().toLowerCase() === 'authorization')) throw new Error('Remove the manual Authorization header.');
                const account = await this.credentialAccount(parsedUrl);
                if (!window.confirm('Send the saved bearer token to ' + parsedUrl.origin + '?')) {
                    responseStatus.textContent = 'Cancelled.';
                    return;
                }
                const value = await this.credentialStore.getPassword('NEXCODE.API', account);
                controller.signal.throwIfAborted();
                if (!value || this.isDisposed || this.permissions.get('secret') === 'deny') throw new Error('No authorized token available.');
                headers.Authorization = 'Bearer ' + value;
            }
            const options: RequestInit = { method, headers, referrerPolicy: 'no-referrer', redirect: 'error', credentials: 'omit' };
            if (method !== 'GET' && body) {
                options.body = body;
            }
            const response = await fetch(parsedUrl.toString(), { ...options, signal: controller.signal });
            const headerLines: string[] = [];
            response.headers.forEach((value, name) => headerLines.push(`${name}: ${value}`));
            const headersText = headerLines.join('\n');
            const text = await readBoundedResponse(response);
            controller.signal.throwIfAborted();
            if (this.activeRequest !== controller || this.isDisposed) return;
            responseStatus.textContent = `${response.status} ${response.statusText}`;
            responseHeaders.textContent = headersText;
            responseBody.textContent = text;
        } catch (error) {
            if (this.activeRequest !== controller || this.isDisposed) return;
            responseStatus.textContent = timedOut ? 'Request timed out after 30 seconds.' : controller.signal.aborted
                ? 'Request cancelled.'
                : `Request failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            clearTimeout(timeout);
            if (this.activeRequest === controller) {
                this.activeRequest = undefined;
                send.disabled = false;
                cancel.disabled = true;
            }
        }
    }
}
