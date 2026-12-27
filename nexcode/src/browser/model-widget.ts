import { enforceNetworkMode } from '../common/managed-network';
import { SecurityService } from '../common/security-service';
import { WorkspaceSession } from './workspace-session';
import { checkProviderAccess, selectionEvent, workspaceModels } from './model-session';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser/widgets/widget';
import { PermissionService } from './permission-service';
import { providerCapabilities } from './provider-capabilities';
import {
    createModelListRequest,
    defaultAIProviderEndpoints,
    extractAvailableModels,
    saveAIModelSelection
} from '../common/ai-provider-client';

@injectable()
export class ModelWidget extends BaseWidget {
    static readonly ID = 'nexcode.model';
    private discoveryRequest?: AbortController;
    private discovered?: { provider: string; endpoint: string; models: Set<string> };

    constructor(@inject(SecurityService) private readonly securityService: SecurityService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(PermissionService) private readonly permissions: PermissionService) {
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
        apiKey.placeholder = 'API key (current session only)';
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

        const note = document.createElement('small');
        note.style.gridColumn = '1 / -1';
        note.textContent = 'In Ask mode, Discover Models permits one request to the displayed local endpoint. Remote destinations require confirmation.';
        form.append(provider, endpoint, apiKey, note, test, cancel);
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
        this.addEventListener(endpoint, 'input', () => { apiKey.value = ''; invalidate(); });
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
        this.addEventListener(useModel, 'click', () => {
            if (this.discovered?.provider !== provider.value || this.discovered.endpoint !== endpoint.value ||
                !this.discovered.models.has(modelList.value)) {
                invalidate();
                apiKey.value = '';
                return;
            }
            this.saveModelSelection(provider.value, endpoint.value, modelList.value, status);
        });
        this.addEventListener(provider, 'change', () => {
            invalidate();
            apiKey.value = '';
            apiKey.disabled = provider.value === 'ollama';
            if (Object.values(defaultAIProviderEndpoints).includes(endpoint.value)) {
                endpoint.value = defaultAIProviderEndpoints[provider.value as keyof typeof defaultAIProviderEndpoints];
            }
        });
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
            const payload: unknown = await response.json();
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

    private saveModelSelection(providerValue: string, endpointValue: string, modelName: string, status: HTMLElement): void {
        try {
            const selection = saveAIModelSelection(workspaceModels(window.localStorage, this.session.key), providerValue, endpointValue, modelName);
            window.dispatchEvent(new CustomEvent(selectionEvent, { detail: this.session.key }));
            status.textContent = `Saved ${selection.provider} model "${selection.model}" for Agent Studio. API keys are not saved.`;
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
