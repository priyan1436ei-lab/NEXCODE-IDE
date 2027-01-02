import { StudioWidget } from './studio-widget';
import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { enforceNetworkMode } from '../common/managed-network';
import { SecurityService } from '../common/security-service';
import { WorkspaceSession } from './workspace-session';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { checkProviderAccess, selectionEvent, workspaceModels } from './model-session';
import { inject, injectable } from '@theia/core/shared/inversify';
import { PermissionService } from './permission-service';
import { providerCapabilities } from './provider-capabilities';
import {
    aiCredentialAccount,
    createModelListRequest,
    defaultAIProviderEndpoints,
    extractAvailableModels,
    MAX_MODEL_LIST_RESPONSE_BYTES,
    readBoundedJsonResponse,
    saveAIModelSelection
} from '../common/ai-provider-client';

@injectable()
export class ModelWidget extends StudioWidget {
    static readonly ID = 'nexcode.model';
    private discoveryRequest?: AbortController;
    private discovered?: { provider: string; endpoint: string; models: Set<string> };
    private credentialLookup = 0;

    constructor(@inject(SecurityService) private readonly securityService: SecurityService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(KeyStoreService) private readonly credentialStore: KeyStoreService,
        @inject(WorkspaceTrustService) private readonly trust: WorkspaceTrustService) {
        super();
        this.id = ModelWidget.ID;
        this.title.label = 'Models';
        this.title.caption = 'Connect local and cloud AI providers';
        this.title.iconClass = 'codicon codicon-hubot';
        this.addClass('nexcode-model-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-model-content';
        const heading = document.createElement('h2');
        heading.textContent = 'AI Model Studio';
        const capability = document.createElement('p');
        capability.className = 'nexcode-model-status';
        capability.textContent = providerCapabilities.map(provider =>
            `${provider.name}: ${provider.streaming ? 'streaming' : 'no streaming'}; ${provider.local ? 'local' : 'cloud/custom'}`
        ).join(' | ');

        const form = document.createElement('form');
        form.className = 'nexcode-model-form';
        const provider = document.createElement('select');
        provider.className = 'nexcode-model-provider';
        provider.setAttribute('aria-label', 'Model provider');
        for (const [value, label] of [
            ['ollama', 'Ollama'],
            ['openai-compatible', 'OpenAI-compatible'],
            ['gemini', 'Google Gemini'],
            ['anthropic', 'Anthropic Claude']
        ] as const) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            provider.append(option);
        }
        const endpoint = document.createElement('input');
        endpoint.className = 'nexcode-model-endpoint';
        endpoint.type = 'url';
        endpoint.value = 'http://127.0.0.1:11434';
        endpoint.setAttribute('aria-label', 'Model endpoint');
        const apiKey = document.createElement('input');
        apiKey.className = 'nexcode-model-api-key';
        apiKey.type = 'password';
        apiKey.autocomplete = 'off';
        apiKey.placeholder = 'API key (saved securely)';
        apiKey.setAttribute('aria-label', 'Model API key');
        apiKey.disabled = true;

        const test = document.createElement('button');
        test.className = 'theia-button';
        test.type = 'submit';
        test.textContent = 'Discover Models';
        const cancel = document.createElement('button');
        cancel.className = 'theia-button';
        cancel.type = 'button';
        cancel.textContent = 'Cancel Discovery';
        cancel.disabled = true;

        const status = document.createElement('p');
        status.className = 'nexcode-model-status';
        status.setAttribute('role', 'status');

        const modelList = document.createElement('select');
        modelList.className = 'nexcode-model-list';
        modelList.setAttribute('aria-label', 'Available models');
        modelList.disabled = true;
        const useModel = document.createElement('button');
        useModel.className = 'theia-button nexcode-model-use';
        useModel.type = 'button';
        useModel.textContent = 'Use Selected Model in Agent';
        useModel.disabled = true;
        const removeKey = document.createElement('button');
        removeKey.className = 'theia-button secondary';
        removeKey.type = 'button';
        removeKey.textContent = 'Remove Saved API Key';
        removeKey.disabled = true;

        const note = document.createElement('small');
        note.style.gridColumn = '1 / -1';
        note.textContent = 'In Ask mode, Discover Models permits one request to the displayed local endpoint. Remote destinations require confirmation. Theia uses the OS credential vault when available; otherwise keys remain in app memory and are lost on exit.';
        form.append(provider, endpoint, apiKey, note, test, cancel, removeKey);
        content.append(heading, capability, form, status, modelList, useModel);
        this.node.append(content);

        const invalidate = (): void => {
            this.discovered = undefined;
            const active = this.discoveryRequest;
            this.discoveryRequest = undefined;
            active?.abort();
            status.textContent = active ? 'Model discovery cancelled.' : 'Discover models again to use this configuration.';
            modelList.replaceChildren();
            modelList.disabled = useModel.disabled = cancel.disabled = true;
            test.disabled = false;
        };
        this.addEventListener(endpoint, 'input', () => { this.credentialLookup++; apiKey.value = ''; invalidate(); });
        this.addEventListener(apiKey, 'input', () => { this.credentialLookup++; });
        this.addEventListener(apiKey, 'input', invalidate);
        this.toDispose.push(this.session.onDidSwitch(() => {
            invalidate();
            provider.value = 'ollama';
            endpoint.value = defaultAIProviderEndpoints.ollama;
            apiKey.value = '';
            apiKey.disabled = true;
            status.textContent = '';
        }));
        this.toDispose.push({ dispose: () => { apiKey.value = ''; invalidate(); } });
        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            this.discovered = undefined;
            void this.session.track('Discovering models', () =>
                this.testConnection(provider.value, endpoint.value, apiKey.value, status, modelList, useModel, test, cancel));
        });
        this.addEventListener(cancel, 'click', invalidate);
        this.addEventListener(removeKey, 'click', () => {
            void this.removeSavedCredential(provider.value, endpoint.value, apiKey, status, removeKey);
        });
        this.addEventListener(endpoint, 'change', () => { void this.refreshCredentialState(provider.value, endpoint.value, apiKey, removeKey); });
        this.toDispose.push(this.session.onDidSwitch(() => {
            this.credentialLookup++;
            apiKey.value = '';
            void this.refreshCredentialState(provider.value, endpoint.value, apiKey, removeKey);
        }));
        void this.refreshCredentialState(provider.value, endpoint.value, apiKey, removeKey);
        this.addEventListener(useModel, 'click', async () => {
            if (this.discovered?.provider !== provider.value || this.discovered.endpoint !== endpoint.value ||
                !this.discovered.models.has(modelList.value)) {
                invalidate();
                apiKey.value = '';
                return;
            }
            await this.saveModelSelection(provider.value, endpoint.value, modelList.value, apiKey.value, status);
            await this.refreshCredentialState(provider.value, endpoint.value, apiKey, removeKey);
        });
        this.addEventListener(provider, 'change', () => {
            invalidate();
            apiKey.value = '';
            apiKey.disabled = provider.value === 'ollama';
            if (Object.values(defaultAIProviderEndpoints).includes(endpoint.value)) {
                endpoint.value = defaultAIProviderEndpoints[provider.value as keyof typeof defaultAIProviderEndpoints];
            }
            void this.refreshCredentialState(provider.value, endpoint.value, apiKey, removeKey);
        });
    }

    private async refreshCredentialState(
        provider: string, endpoint: string, apiKey: HTMLInputElement, button: HTMLButtonElement
    ): Promise<void> {
        const request = ++this.credentialLookup;
        const workspaceKey = this.session.key;
        const epoch = this.session.epoch;
        apiKey.value = '';
        button.disabled = true;
        if (provider === 'ollama' || !workspaceKey || this.trust.currentWorkspaceTrust !== true) return;
        try {
            if (provider !== 'openai-compatible' && provider !== 'gemini' && provider !== 'anthropic') return;
            const account = aiCredentialAccount(workspaceKey, provider, endpoint);
            const saved = await this.credentialStore.getPassword('NEXCODE.AI', account);
            if (request !== this.credentialLookup || epoch !== this.session.epoch || workspaceKey !== this.session.key) return;
            apiKey.value = saved ?? '';
            button.disabled = !saved;
        } catch {
            if (request === this.credentialLookup) button.disabled = true;
        }
    }

    private async removeSavedCredential(
        provider: string, endpoint: string, apiKey: HTMLInputElement,
        status: HTMLElement, button: HTMLButtonElement
    ): Promise<void> {
        const request = ++this.credentialLookup;
        const workspaceKey = this.session.key;
        const epoch = this.session.epoch;
        button.disabled = true;
        try {
            if (!workspaceKey) throw new Error('Open a workspace before removing provider credentials.');
            if (provider !== 'openai-compatible' && provider !== 'gemini' && provider !== 'anthropic') {
                throw new Error('Select a remote provider before removing its API key.');
            }
            const account = aiCredentialAccount(workspaceKey, provider, endpoint);
            const removed = await this.credentialStore.deletePassword('NEXCODE.AI', account);
            if (request !== this.credentialLookup || epoch !== this.session.epoch || workspaceKey !== this.session.key) return;
            apiKey.value = '';
            status.textContent = removed ? 'Saved API key removed from Theia credential service.' : 'No saved API key was found.';
        } catch (error) {
            if (request === this.credentialLookup && epoch === this.session.epoch && workspaceKey === this.session.key) {
                status.textContent = `Could not remove the saved API key: ${error instanceof Error ? error.message : String(error)}`;
            }
        } finally {
            if (request === this.credentialLookup && epoch === this.session.epoch && workspaceKey === this.session.key) {
                await this.refreshCredentialState(provider, endpoint, apiKey, button);
            }
        }
    }

    private async testConnection(
        providerValue: string,
        endpointValue: string,
        apiKey: string,
        status: HTMLElement,
        modelList: HTMLSelectElement,
        useModel: HTMLButtonElement,
        test: HTMLButtonElement,
        cancel: HTMLButtonElement
    ): Promise<void> {
        const providerName = providerValue === 'ollama' ? 'Ollama'
            : providerValue === 'gemini' ? 'Google Gemini'
                : providerValue === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible provider';
        status.textContent = `Discovering ${providerName} models...`;
        modelList.replaceChildren();
        modelList.disabled = true;
        useModel.disabled = true;
        const controller = new AbortController();
        this.discoveryRequest?.abort();
        this.discoveryRequest = controller;
        const deadline = setTimeout(() => controller.abort(), 20000);
        test.disabled = true;
        cancel.disabled = false;
        try {
            if (!await this.trust.getWorkspaceTrust()) throw new Error('Model discovery requires a trusted workspace.');
            controller.signal.throwIfAborted();
            const request = createModelListRequest(providerValue, endpointValue, apiKey);
            enforceNetworkMode(await this.securityService.managedNetworkMode(), request.url);
            if (this.isDisposed) return;
            controller.signal.throwIfAborted();
            checkProviderAccess(this.permissions, request.url, 'Discover models');
            const response = await fetch(request.url, { ...request.init, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: controller.signal });
            if (response.status === 401 || response.status === 403) throw new Error('Access refused. Check the API key and provider permissions.');
            if (response.status === 429) throw new Error('Provider rate limit or quota reached. Try again later.');
            if (!response.ok) {
                throw new Error(`${providerName} returned HTTP ${response.status}.`);
            }
            const payload = await readBoundedJsonResponse(response, MAX_MODEL_LIST_RESPONSE_BYTES);
            if (this.discoveryRequest !== controller) return;
            controller.signal.throwIfAborted();
            const models = extractAvailableModels(providerValue, payload);
            if (!models) {
                throw new Error(`${providerName} returned an invalid model list.`);
            }
            if (models.length === 0) {
                status.textContent = providerValue === 'ollama'
                    ? 'Connected, but no local models are installed.'
                    : 'Connected, but the provider returned no models.';
                return;
            }
            for (const model of models) {
                const option = document.createElement('option');
                option.value = model.id;
                const size = model.size ? ` • ${this.formatBytes(model.size)}` : '';
                option.textContent = `${model.id}${size}`;
                modelList.append(option);
            }
            this.discovered = { provider: providerValue, endpoint: endpointValue, models: new Set(models.map(model => model.id)) };
            modelList.disabled = false;
            useModel.disabled = false;
            status.textContent = providerValue === 'ollama'
                ? `Connected • ${models.length} local model${models.length === 1 ? '' : 's'} available`
                : `Connected • ${models.length} models available`;
        } catch (error) {
            if (this.discoveryRequest !== controller) return;
            status.textContent = controller.signal.aborted
                ? 'Model discovery timed out after 20 seconds. Check the endpoint and try again.'
                : error instanceof SyntaxError ? 'Provider returned malformed JSON.'
                : `Connection failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            clearTimeout(deadline);
            if (this.discoveryRequest === controller) {
                this.discoveryRequest = undefined;
                test.disabled = false;
                cancel.disabled = true;
            }
        }
    }

    private async saveModelSelection(providerValue: string, endpointValue: string, modelName: string, apiKey: string, status: HTMLElement): Promise<void> {
        const request = ++this.credentialLookup;
        const workspaceKey = this.session.key;
        const epoch = this.session.epoch;
        try {
            if (providerValue !== 'ollama') {
                if (!apiKey.trim()) throw new Error('Enter an API key before saving this model.');
                if (providerValue !== 'openai-compatible' && providerValue !== 'gemini' && providerValue !== 'anthropic') {
                    throw new Error('Select a supported AI provider.');
                }
                const account = aiCredentialAccount(workspaceKey, providerValue, endpointValue);
                await this.credentialStore.setPassword('NEXCODE.AI', account, apiKey.trim());
            }
            if (request !== this.credentialLookup || epoch !== this.session.epoch || workspaceKey !== this.session.key) return;
            const selection = saveAIModelSelection(workspaceModels(window.localStorage, workspaceKey), providerValue, endpointValue, modelName);
            if (epoch !== this.session.epoch || workspaceKey !== this.session.key) return;
            window.dispatchEvent(new CustomEvent(selectionEvent, { detail: workspaceKey }));
            status.textContent = selection.provider === 'ollama'
                ? `Saved Ollama model "${selection.model}" for Agent Studio.`
                : `Saved ${selection.provider} model "${selection.model}" and its API key through Theia's credential service. OS-vault persistence depends on system credential-provider availability.`;
        } catch (error) {
            status.textContent = `Could not save model selection: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private formatBytes(bytes: number): string {
        if (bytes < 1024 * 1024 * 1024) {
            return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
        }
        return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
    }
}
