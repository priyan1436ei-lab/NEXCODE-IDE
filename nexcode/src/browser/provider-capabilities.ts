export type ProviderKind = 'ollama' | 'openai-compatible' | 'gemini' | 'anthropic';

export interface ProviderCapability {
    id: ProviderKind;
    name: string;
    streaming: boolean;
    toolCalling: boolean;
    imageInput: boolean;
    local: boolean;
}

export const providerCapabilities: ProviderCapability[] = [
    {
        id: 'ollama',
        name: 'Ollama',
        streaming: true,
        toolCalling: false,
        imageInput: false,
        local: true
    },
    {
        id: 'openai-compatible',
        name: 'OpenAI-compatible',
        streaming: true,
        toolCalling: false,
        imageInput: false,
        local: false
    },
    {
        id: 'gemini',
        name: 'Google Gemini',
        streaming: true,
        toolCalling: false,
        imageInput: false,
        local: false
    },
    {
        id: 'anthropic',
        name: 'Anthropic Claude',
        streaming: true,
        toolCalling: false,
        imageInput: false,
        local: false
    }
];
