export type AIProvider = 'ollama' | 'openai-compatible' | 'gemini' | 'anthropic';
export type ChatMessageRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
    role: ChatMessageRole;
    content: string;
}

export interface ChatRequest {
    url: string;
    init: RequestInit;
}

export interface AvailableModel {
    id: string;
    size?: number;
}

export interface AIModelSelection {
    provider: AIProvider;
    endpoint: string;
    model: string;
}

export interface ProviderTokenUsage {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
}

export class AIProviderHttpError extends Error {
    readonly retryable: boolean;

    constructor(providerName: string, readonly status: number) {
        super(`${providerName} returned HTTP ${status}.`);
        this.name = 'AIProviderHttpError';
        this.retryable = status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
    }
}

const MAX_STREAM_RESPONSE_BYTES = 1024 * 1024;
export const MAX_CHAT_JSON_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_MODEL_LIST_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface StringStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export const defaultAIProviderEndpoints: Record<AIProvider, string> = {
    ollama: 'http://127.0.0.1:11434',
    'openai-compatible': 'https://api.openai.com/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
    anthropic: 'https://api.anthropic.com/v1'
};

export async function readBoundedJsonResponse(response: Response, maximumBytes: number): Promise<unknown> {
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
        throw new Error('A positive safe response byte limit is required.');
    }
    if (!response.body) {
        throw new Error('AI provider response does not contain a body.');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let responseBytes = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value) continue;
            responseBytes += value.byteLength;
            if (responseBytes > maximumBytes) {
                try {
                    await reader.cancel();
                } catch (error) {
                    const reason = error instanceof Error ? error.message : String(error);
                    throw new Error(`AI provider response exceeded its ${maximumBytes}-byte limit; cancellation failed: ${reason}`);
                }
                throw new Error(`AI provider response exceeded its ${maximumBytes}-byte limit.`);
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(responseBytes);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes));
}

interface ProviderEndpoint {
    provider: AIProvider;
    endpoint: URL;
    headers: Record<string, string>;
}

export const aiModelSelectionStorageKey = 'nexcode.ai-model-selection.v1';

function isLoopbackHostname(hostname: string): boolean {
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

export function aiCredentialAccount(workspace: string, provider: AIProvider, endpoint: string): string {
    if (!workspace.trim()) {
        throw new Error('Open a workspace before accessing provider credentials.');
    }
    if (provider !== 'ollama' && provider !== 'openai-compatible' && provider !== 'gemini' && provider !== 'anthropic') {
        throw new Error('Select a supported AI provider.');
    }
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('Use an HTTP or HTTPS endpoint.');
    }
    if (url.username || url.password || url.search || url.hash) {
        throw new Error('Use an endpoint without embedded credentials, query, or fragment.');
    }
    if (provider !== 'ollama' && url.protocol !== 'https:' && !isLoopbackHostname(url.hostname)) {
        throw new Error('Remote AI providers require HTTPS.');
    }
    return `NEXCODE.AI:${encodeURIComponent(workspace)}:${provider}:${encodeURIComponent(url.href.replace(/\/+$/, ''))}`;
}

export function saveAIModelSelection(
    storage: StringStorage,
    providerValue: string,
    endpointValue: string,
    modelValue: string
): AIModelSelection {
    const selection = validateAIModelSelection(providerValue, endpointValue, modelValue);
    storage.setItem(aiModelSelectionStorageKey, JSON.stringify(selection));
    return selection;
}

export function readAIModelSelection(storage: StringStorage): AIModelSelection | undefined {
    const raw = storage.getItem(aiModelSelectionStorageKey);
    if (raw === null) {
        return undefined;
    }
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch (error) {
        if (error instanceof SyntaxError) {
            throw new Error('The saved AI model selection contains invalid JSON.');
        }
        throw error;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The saved AI model selection has an invalid shape.');
    }
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length !== 3 || typeof record.provider !== 'string'
        || typeof record.endpoint !== 'string' || typeof record.model !== 'string') {
        throw new Error('The saved AI model selection has an invalid shape.');
    }
    return validateAIModelSelection(record.provider, record.endpoint, record.model);
}

export function createChatRequest(
    providerValue: string,
    endpointValue: string,
    apiKey: string,
    model: string,
    messages: ChatMessage[],
    jsonMode: boolean,
    signal?: AbortSignal,
    streaming = false
): ChatRequest {
    if (providerValue !== 'ollama' && providerValue !== 'openai-compatible' && providerValue !== 'gemini'
        && providerValue !== 'anthropic') {
        throw new Error('Select a supported AI provider.');
    }
    if (!model.trim()) {
        throw new Error('Enter a model name.');
    }
    const { provider, endpoint, headers } = validatedProviderEndpoint(providerValue, endpointValue, apiKey);
    let url: string;
    let requestBody: Record<string, unknown>;
    if (provider === 'ollama') {
        url = `${endpoint.href.replace(/\/+$/, '')}/api/chat`;
        requestBody = { model, stream: streaming, ...(jsonMode ? { format: 'json' } : {}), messages };
    } else if (provider === 'openai-compatible') {
        url = `${endpoint.href.replace(/\/+$/, '')}/chat/completions`;
        requestBody = {
            model,
            stream: streaming,
            ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
            messages
        };
    } else if (provider === 'gemini') {
        const modelId = model.trim().replace(/^models\//, '');
        const action = streaming ? 'streamGenerateContent?alt=sse' : 'generateContent';
        url = `${endpoint.href.replace(/\/+$/, '')}/models/${encodeURIComponent(modelId)}:${action}`;
        const systemInstruction = messages
            .filter(message => message.role === 'system')
            .map(message => message.content)
            .join('\n')
            .trim();
        requestBody = {
            contents: messages
                .filter(message => message.role !== 'system')
                .map(message => ({
                    role: message.role === 'assistant' ? 'model' : 'user',
                    parts: [{ text: message.content }]
                })),
            ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
            ...(jsonMode ? { generationConfig: { responseMimeType: 'application/json' } } : {})
        };
    } else {
        url = `${endpoint.href.replace(/\/+$/, '')}/messages`;
        const systemInstruction = messages
            .filter(message => message.role === 'system')
            .map(message => message.content)
            .concat(jsonMode ? ['Respond with one JSON object and no markdown.'] : [])
            .join('\n')
            .trim();
        requestBody = {
            model,
            max_tokens: 8192,
            stream: streaming,
            messages: messages
                .filter(message => message.role !== 'system')
                .map(message => ({ role: message.role, content: message.content })),
            ...(systemInstruction ? { system: systemInstruction } : {})
        };
    }

    return {
        url,
        init: {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody),
            redirect: 'error',
            ...(signal ? { signal } : {})
        }
    };
}

export function createModelListRequest(providerValue: string, endpointValue: string, apiKey: string): ChatRequest {
    const { provider, endpoint, headers } = validatedProviderEndpoint(providerValue, endpointValue, apiKey);
    const url = provider === 'ollama'
        ? `${endpoint.href.replace(/\/+$/, '')}/api/tags`
        : `${endpoint.href.replace(/\/+$/, '')}/models`;
    const requestHeaders: Record<string, string> = {};
    if (provider === 'gemini') {
        requestHeaders['x-goog-api-key'] = headers['x-goog-api-key'];
    } else if (provider === 'anthropic') {
        requestHeaders['x-api-key'] = headers['x-api-key'];
        requestHeaders['anthropic-version'] = headers['anthropic-version'];
    } else if (provider === 'openai-compatible') {
        requestHeaders.Authorization = headers.Authorization;
    }
    return { url, init: { method: 'GET', headers: requestHeaders, redirect: 'error' } };
}

export async function* streamChatContent(
    providerValue: string,
    body: ReadableStream<Uint8Array>,
    onUsage?: (usage: ProviderTokenUsage) => void
): AsyncGenerator<string> {
    if (providerValue !== 'ollama' && providerValue !== 'openai-compatible' && providerValue !== 'gemini'
        && providerValue !== 'anthropic') {
        throw new Error('Select a supported AI provider.');
    }
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const parser = new ChatStreamParser(providerValue, onUsage);
    let responseBytes = 0;
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (value) {
                responseBytes += value.byteLength;
                if (responseBytes > MAX_STREAM_RESPONSE_BYTES) {
                    try {
                        await reader.cancel();
                    } catch (error) {
                        const reason = error instanceof Error ? error.message : String(error);
                        throw new Error(`AI provider stream exceeded the 1 MiB response limit; cancellation failed: ${reason}`);
                    }
                    throw new Error('AI provider stream exceeded the 1 MiB response limit.');
                }
            }
            const text = decoder.decode(value, { stream: !done });
            for (const content of parser.push(text, done)) {
                yield content;
            }
            if (done) {
                return;
            }
        }
    } finally {
        reader.releaseLock();
    }
}

export function extractChatUsage(providerValue: string, payload: unknown): ProviderTokenUsage | undefined {
    if (providerValue !== 'ollama' && providerValue !== 'openai-compatible' && providerValue !== 'gemini'
        && providerValue !== 'anthropic') {
        return undefined;
    }
    const root = asRecord(payload);
    if (!root) return undefined;

    let usage: Record<string, unknown> | undefined;
    let input: unknown;
    let output: unknown;
    let total: unknown;
    if (providerValue === 'ollama') {
        input = root.prompt_eval_count;
        output = root.eval_count;
        total = root.total_tokens;
    } else if (providerValue === 'openai-compatible') {
        usage = asRecord(root.usage);
        input = usage?.prompt_tokens;
        output = usage?.completion_tokens;
        total = usage?.total_tokens;
    } else if (providerValue === 'gemini') {
        usage = asRecord(root.usageMetadata);
        input = usage?.promptTokenCount;
        output = usage?.candidatesTokenCount;
        total = usage?.totalTokenCount;
    } else {
        const message = asRecord(root.message);
        usage = asRecord(root.usage) ?? asRecord(message?.usage);
        input = usage?.input_tokens;
        output = usage?.output_tokens;
        total = usage?.total_tokens;
    }

    const inputTokens = tokenCount(input);
    const outputTokens = tokenCount(output);
    const reportedTotal = tokenCount(total);
    const computedTotal = inputTokens !== undefined && outputTokens !== undefined
        ? inputTokens + outputTokens
        : undefined;
    const totalTokens = reportedTotal ?? (
        computedTotal !== undefined && Number.isSafeInteger(computedTotal) ? computedTotal : undefined
    );
    if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return undefined;
    return {
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(outputTokens === undefined ? {} : { outputTokens }),
        ...(totalTokens === undefined ? {} : { totalTokens })
    };
}

export function extractAvailableModels(providerValue: string, payload: unknown): AvailableModel[] | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return undefined;
    }
    const entries = (providerValue === 'ollama' || providerValue === 'gemini') && 'models' in payload
        ? payload.models
        : (providerValue === 'openai-compatible' || providerValue === 'anthropic') && 'data' in payload
            ? payload.data
            : undefined;
    if (!Array.isArray(entries)) {
        return undefined;
    }
    const models: AvailableModel[] = [];
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue;
        }
        const record = entry as Record<string, unknown>;
        const id = providerValue === 'ollama' || providerValue === 'gemini' ? record.name : record.id;
        if (typeof id !== 'string' || !id.trim()) {
            continue;
        }
        const modelId = providerValue === 'gemini' ? id.trim().replace(/^models\//, '') : id.trim();
        if (providerValue === 'gemini' && Array.isArray(record.supportedGenerationMethods)
            && !record.supportedGenerationMethods.includes('generateContent')) {
            continue;
        }
        const model: AvailableModel = { id: modelId };
        if (providerValue === 'ollama' && typeof record.size === 'number' && Number.isFinite(record.size) && record.size > 0) {
            model.size = record.size;
        }
        if (!models.some(existing => existing.id === model.id)) {
            models.push(model);
        }
    }
    return models;
}

export function extractChatContent(providerValue: string, payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return undefined;
    }
    if (providerValue === 'ollama' && 'message' in payload) {
        const message = payload.message;
        if (message && typeof message === 'object' && !Array.isArray(message)
            && 'content' in message && typeof message.content === 'string') {
            return message.content.trim();
        }
        return undefined;
    }
    if (providerValue === 'openai-compatible' && 'choices' in payload && Array.isArray(payload.choices)) {
        const firstChoice: unknown = payload.choices[0];
        if (!firstChoice || typeof firstChoice !== 'object' || Array.isArray(firstChoice) || !('message' in firstChoice)) {
            return undefined;
        }
        const message = firstChoice.message;
        if (message && typeof message === 'object' && !Array.isArray(message)
            && 'content' in message && typeof message.content === 'string') {
            return message.content.trim();
        }
    }
    if (providerValue === 'gemini') {
        return extractGeminiText(payload)?.trim();
    }
    if (providerValue === 'anthropic') {
        return extractAnthropicText(payload)?.trim();
    }
    return undefined;
}

class ChatStreamParser {
    private pending = '';
    private eventData: string[] = [];

    constructor(
        private readonly provider: AIProvider,
        private readonly onUsage?: (usage: ProviderTokenUsage) => void
    ) {}

    push(text: string, final: boolean): string[] {
        this.pending += text;
        const output: string[] = [];
        let lineEnd = this.pending.indexOf('\n');
        while (lineEnd >= 0) {
            const line = this.pending.slice(0, lineEnd).replace(/\r$/, '');
            this.pending = this.pending.slice(lineEnd + 1);
            output.push(...this.consumeLine(line));
            lineEnd = this.pending.indexOf('\n');
        }
        if (final) {
            if (this.pending) {
                output.push(...this.consumeLine(this.pending.replace(/\r$/, '')));
                this.pending = '';
            }
            if (this.provider !== 'ollama') {
                output.push(...this.consumeOpenAIEvent());
            }
        }
        return output;
    }

    private consumeLine(line: string): string[] {
        if (this.provider === 'ollama') {
            return line.trim() ? this.parseChunk(line) : [];
        }
        if (!line) {
            return this.consumeOpenAIEvent();
        }
        if (line.startsWith(':')) {
            return [];
        }
        if (line.startsWith('data:')) {
            const data = line.slice('data:'.length);
            this.eventData.push(data.startsWith(' ') ? data.slice(1) : data);
        }
        return [];
    }

    private consumeOpenAIEvent(): string[] {
        if (this.eventData.length === 0) {
            return [];
        }
        const data = this.eventData.join('\n');
        this.eventData = [];
        if (data === '[DONE]') {
            return [];
        }
        return this.parseChunk(data);
    }

    private parseChunk(data: string): string[] {
        let payload: unknown;
        try {
            payload = JSON.parse(data);
        } catch (error) {
            if (error instanceof SyntaxError) {
                throw new Error(`${this.provider} returned an invalid streaming JSON chunk.`);
            }
            throw error;
        }
        const usage = extractChatUsage(this.provider, payload);
        if (usage) this.onUsage?.(usage);
        const content = extractChatDelta(this.provider, payload);
        return content === undefined ? [] : [content];
    }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : undefined;
}

function tokenCount(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function extractChatDelta(provider: AIProvider, payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return undefined;
    }
    if (provider === 'ollama' && 'message' in payload) {
        const message = payload.message;
        if (message && typeof message === 'object' && !Array.isArray(message)
            && 'content' in message && typeof message.content === 'string') {
            return message.content;
        }
        return undefined;
    }
    if (provider === 'openai-compatible' && 'choices' in payload && Array.isArray(payload.choices)) {
        const firstChoice: unknown = payload.choices[0];
        if (!firstChoice || typeof firstChoice !== 'object' || Array.isArray(firstChoice) || !('delta' in firstChoice)) {
            return undefined;
        }
        const delta = firstChoice.delta;
        if (delta && typeof delta === 'object' && !Array.isArray(delta)
            && 'content' in delta && typeof delta.content === 'string') {
            return delta.content;
        }
    }
    if (provider === 'gemini') {
        return extractGeminiText(payload);
    }
    if (provider === 'anthropic' && 'type' in payload && payload.type === 'content_block_delta'
        && 'delta' in payload) {
        const delta = payload.delta;
        if (delta && typeof delta === 'object' && !Array.isArray(delta)
            && 'type' in delta && delta.type === 'text_delta'
            && 'text' in delta && typeof delta.text === 'string') {
            return delta.text;
        }
    }
    return undefined;
}

function extractGeminiText(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('candidates' in payload)
        || !Array.isArray(payload.candidates)) {
        return undefined;
    }
    const firstCandidate: unknown = payload.candidates[0];
    if (!firstCandidate || typeof firstCandidate !== 'object' || Array.isArray(firstCandidate)
        || !('content' in firstCandidate)) {
        return undefined;
    }
    const content = firstCandidate.content;
    if (!content || typeof content !== 'object' || Array.isArray(content)
        || !('parts' in content) || !Array.isArray(content.parts)) {
        return undefined;
    }
    const text = content.parts.flatMap((part: unknown) =>
        part && typeof part === 'object' && !Array.isArray(part) && 'text' in part && typeof part.text === 'string'
            ? [part.text]
            : []
    ).join('');
    return text || undefined;
}

function extractAnthropicText(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('content' in payload)
        || !Array.isArray(payload.content)) {
        return undefined;
    }
    const text = payload.content.flatMap((part: unknown) =>
        part && typeof part === 'object' && !Array.isArray(part)
            && 'type' in part && part.type === 'text'
            && 'text' in part && typeof part.text === 'string'
            ? [part.text]
            : []
    ).join('');
    return text || undefined;
}

function validatedProviderEndpoint(providerValue: string, endpointValue: string, apiKey: string): ProviderEndpoint {
    const { provider, endpoint } = validateProviderBase(providerValue, endpointValue);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (provider === 'ollama') {
        if (apiKey) {
            throw new Error('API keys are only used by remote AI providers.');
        }
    } else {
        if (!apiKey.trim()) {
            const providerName = provider === 'gemini' ? 'Google Gemini'
                : provider === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible';
            throw new Error(`Enter an API key for the ${providerName} provider.`);
        }
        if (provider === 'gemini') {
            headers['x-goog-api-key'] = apiKey.trim();
        } else if (provider === 'anthropic') {
            headers['x-api-key'] = apiKey.trim();
            headers['anthropic-version'] = '2023-06-01';
        } else {
            headers.Authorization = `Bearer ${apiKey.trim()}`;
        }
    }
    return { provider, endpoint, headers };
}

function validateProviderBase(providerValue: string, endpointValue: string): Pick<ProviderEndpoint, 'provider' | 'endpoint'> {
    if (providerValue !== 'ollama' && providerValue !== 'openai-compatible' && providerValue !== 'gemini'
        && providerValue !== 'anthropic') {
        throw new Error('Select a supported AI provider.');
    }
    const endpoint = new URL(endpointValue);
    if ((endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:')
        || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error('Use an HTTP or HTTPS endpoint without credentials, query, or fragment.');
    }

    if (providerValue !== 'ollama') {
        if (endpoint.protocol !== 'https:' && !isLoopbackHostname(endpoint.hostname)) {
            const providerName = providerValue === 'gemini' ? 'Google Gemini'
                : providerValue === 'anthropic' ? 'Anthropic Claude' : 'OpenAI-compatible';
            throw new Error(`Remote ${providerName} endpoints require HTTPS.`);
        }
    }
    return { provider: providerValue, endpoint };
}

function validateAIModelSelection(providerValue: string, endpointValue: string, modelValue: string): AIModelSelection {
    const { provider, endpoint } = validateProviderBase(providerValue, endpointValue);
    const model = modelValue.trim();
    if (!model || model.length > 256) {
        throw new Error('Model names must contain between 1 and 256 characters.');
    }
    return { provider, endpoint: endpoint.href.replace(/\/+$/, ''), model };
}
