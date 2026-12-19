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

    constructor(@inject(PermissionService) private readonly permissions: PermissionService) {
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

        form.append(provider, endpoint, apiKey, test, cancel);
        content.append(heading, capability, form, status, modelList, useModel);
        this.node.append(content);

        let currentProvider = provider.value;
        this.addEventListener(form, 'submit', event => {
            event.preventDefault();
            void this.testConnection(provider.value, endpoint.value, apiKey.value, status, modelList, useModel, test, cancel);
        });
        this.addEventListener(cancel, 'click', () => this.discoveryRequest?.abort());
        this.addEventListener(useModel, 'click', () => {
            this.saveModelSelection(provider.value, endpoint.value, modelList.value, status);
        });
        this.addEventListener(provider, 'change', () => {
            this.discoveryRequest?.abort();
            if (provider.value !== currentProvider) {
                apiKey.value = '';
                currentProvider = provider.value;
            }
            apiKey.disabled = provider.value === 'ollama';
            useModel.disabled = true;
            modelList.replaceChildren();
            modelList.disabled = true;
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
        this.discoveryRequest = controller;
        test.disabled = true;
        cancel.disabled = false;
        try {
            if (this.permissions.get('network') === 'deny') {
                throw new Error('Network access is denied by the Permission Dashboard.');
            }
            const request = createModelListRequest(providerValue, endpointValue, apiKey);
            const response = await fetch(request.url, { ...request.init, signal: controller.signal });
            if (!response.ok) {
                throw new Error(`${providerName} returned HTTP ${response.status}.`);
            }
            const payload: unknown = await response.json();
            if (controller.signal.aborted) {
                return;
            }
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
            modelList.disabled = false;
            useModel.disabled = false;
            status.textContent = providerValue === 'ollama'
                ? `Connected • ${models.length} local model${models.length === 1 ? '' : 's'} available`
                : `Connected • ${models.length} models available`;
        } catch (error) {
            status.textContent = controller.signal.aborted
                ? 'Model discovery cancelled.'
                : `Connection failed: ${error instanceof Error ? error.message : String(error)}`;
        } finally {
            if (this.discoveryRequest === controller) {
                this.discoveryRequest = undefined;
                test.disabled = false;
                cancel.disabled = true;
            }
        }
    }

    private saveModelSelection(providerValue: string, endpointValue: string, modelName: string, status: HTMLElement): void {
        try {
            const selection = saveAIModelSelection(window.localStorage, providerValue, endpointValue, modelName);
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
