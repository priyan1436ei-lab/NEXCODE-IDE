import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createChatRequest,
    aiCredentialAccount,
    createModelListRequest,
    extractAvailableModels,
    extractChatContent,
    aiModelSelectionStorageKey,
    readAIModelSelection,
    saveAIModelSelection,
    streamChatContent
} from '../nexcode/lib/common/ai-provider-client.js';

test('builds a non-streaming OpenAI-compatible chat request with an ephemeral authorization header', () => {
    const request = createChatRequest('openai-compatible', 'https://api.example.test/v1/', 'test-key', 'coder-model', [
        { role: 'user', content: 'Plan a change.' }
    ], true);

    assert.equal(request.url, 'https://api.example.test/v1/chat/completions');
    assert.equal(request.init.redirect, 'error');
    assert.equal(new Headers(request.init.headers).get('authorization'), 'Bearer test-key');
    assert.deepEqual(JSON.parse(request.init.body), {
        model: 'coder-model',
        stream: false,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: 'Plan a change.' }]
    });
});

test('builds native Gemini generateContent requests with system instructions and JSON mode', () => {
    const request = createChatRequest('gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-key', 'models/gemini-2.5-flash', [
        { role: 'system', content: 'Return concise JSON.' },
        { role: 'user', content: 'Plan a change.' },
        { role: 'assistant', content: 'Prior response.' }
    ], true);

    assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    assert.equal(request.init.redirect, 'error');
    assert.equal(new Headers(request.init.headers).get('x-goog-api-key'), 'gemini-key');
    assert.deepEqual(JSON.parse(request.init.body), {
        contents: [
            { role: 'user', parts: [{ text: 'Plan a change.' }] },
            { role: 'model', parts: [{ text: 'Prior response.' }] }
        ],
        systemInstruction: { parts: [{ text: 'Return concise JSON.' }] },
        generationConfig: { responseMimeType: 'application/json' }
    });

    const streamRequest = createChatRequest('gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-key', 'gemini-2.5-flash', [
        { role: 'user', content: 'Stream a response.' }
    ], false, undefined, true);
    assert.equal(streamRequest.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
});

test('builds native Anthropic Messages requests with versioned headers and JSON instructions', () => {
    const request = createChatRequest('anthropic', 'https://api.anthropic.com/v1/', 'claude-key', 'claude-test', [
        { role: 'system', content: 'Use the requested schema.' },
        { role: 'user', content: 'Propose a change.' },
        { role: 'assistant', content: 'Earlier result.' }
    ], true);

    assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(request.init.redirect, 'error');
    const headers = new Headers(request.init.headers);
    assert.equal(headers.get('x-api-key'), 'claude-key');
    assert.equal(headers.get('anthropic-version'), '2023-06-01');
    assert.equal(headers.has('authorization'), false);
    assert.deepEqual(JSON.parse(request.init.body), {
        model: 'claude-test',
        max_tokens: 8192,
        stream: false,
        messages: [
            { role: 'user', content: 'Propose a change.' },
            { role: 'assistant', content: 'Earlier result.' }
        ],
        system: 'Use the requested schema.\nRespond with one JSON object and no markdown.'
    });

    const streamRequest = createChatRequest('anthropic', 'https://api.anthropic.com/v1', 'claude-key', 'claude-test', [
        { role: 'user', content: 'Stream a response.' }
    ], false, undefined, true);
    assert.equal(streamRequest.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(JSON.parse(streamRequest.init.body).stream, true);
});

test('requests streamed completions from both provider protocols', () => {
    const messages = [{ role: 'user', content: 'Stream a response.' }];
    const ollama = createChatRequest('ollama', 'http://127.0.0.1:11434', '', 'qwen-coder', messages, false, undefined, true);
    const compatible = createChatRequest('openai-compatible', 'https://api.example.test/v1', 'test-key', 'coder-model', messages, false, undefined, true);

    assert.equal(JSON.parse(ollama.init.body).stream, true);
    assert.equal(JSON.parse(compatible.init.body).stream, true);
});

test('keeps Ollama requests local-protocol compatible and supports cancellation', () => {
    const controller = new AbortController();
    const request = createChatRequest('ollama', 'http://127.0.0.1:11434', '', 'qwen-coder', [
        { role: 'user', content: 'Plan a change.' }
    ], false, controller.signal);

    assert.equal(request.url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(new Headers(request.init.headers).has('authorization'), false);
    assert.equal(request.init.signal, controller.signal);
});

test('rejects missing credentials, insecure remote endpoints, and endpoint-embedded secrets', () => {
    const messages = [{ role: 'user', content: 'Hello.' }];
    assert.throws(() => createChatRequest('openai-compatible', 'https://api.example.test/v1', '', 'model', messages, false), /Enter an API key/);
    assert.throws(() => createChatRequest('openai-compatible', 'http://api.example.test/v1', 'key', 'model', messages, false), /require HTTPS/);
    assert.throws(() => createChatRequest('openai-compatible', 'https://user:pass@api.example.test/v1', 'key', 'model', messages, false), /without credentials/);
    assert.throws(() => createChatRequest('openai-compatible', 'https://api.example.test/v1?token=secret', 'key', 'model', messages, false), /without credentials/);
    assert.throws(() => createChatRequest('gemini', 'https://generativelanguage.googleapis.com/v1beta', '', 'gemini-model', messages, false), /Enter an API key/);
    assert.throws(() => createChatRequest('gemini', 'http://api.example.test/v1beta', 'key', 'gemini-model', messages, false), /require HTTPS/);
    assert.throws(() => createChatRequest('anthropic', 'https://api.anthropic.com/v1', '', 'claude-test', messages, false), /Enter an API key/);
    assert.throws(() => createChatRequest('anthropic', 'http://api.example.test/v1', 'key', 'claude-test', messages, false), /require HTTPS/);
});

test('builds authenticated model-discovery requests and parses both provider response shapes', () => {
    const compatible = createModelListRequest('openai-compatible', 'https://api.example.test/v1', 'test-key');
    assert.equal(compatible.url, 'https://api.example.test/v1/models');
    assert.equal(compatible.init.method, 'GET');
    assert.equal(new Headers(compatible.init.headers).get('authorization'), 'Bearer test-key');

    const ollama = createModelListRequest('ollama', 'http://127.0.0.1:11434', '');
    assert.equal(ollama.url, 'http://127.0.0.1:11434/api/tags');
    assert.deepEqual(extractAvailableModels('ollama', {
        models: [{ name: 'qwen', size: 1024 }, { name: 'nomic' }, { name: '' }]
    }), [{ id: 'qwen', size: 1024 }, { id: 'nomic' }]);
    assert.deepEqual(extractAvailableModels('openai-compatible', {
        data: [{ id: 'gpt-test' }, { id: 'gpt-test' }, {}]
    }), [{ id: 'gpt-test' }]);
    assert.equal(extractAvailableModels('openai-compatible', { models: [] }), undefined);
});

test('discovers only Gemini models that support content generation', () => {
    const request = createModelListRequest('gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-key');
    assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/models');
    assert.equal(new Headers(request.init.headers).get('x-goog-api-key'), 'gemini-key');
    assert.deepEqual(extractAvailableModels('gemini', {
        models: [
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'streamGenerateContent'] },
            { name: 'models/text-embedding', supportedGenerationMethods: ['embedContent'] }
        ]
    }), [{ id: 'gemini-2.5-flash' }]);
});

test('discovers Anthropic models using its API-key and version headers', () => {
    const request = createModelListRequest('anthropic', 'https://api.anthropic.com/v1', 'claude-key');
    assert.equal(request.url, 'https://api.anthropic.com/v1/models');
    const headers = new Headers(request.init.headers);
    assert.equal(headers.get('x-api-key'), 'claude-key');
    assert.equal(headers.get('anthropic-version'), '2023-06-01');
    assert.deepEqual(extractAvailableModels('anthropic', {
        data: [{ id: 'claude-sonnet-test' }, { id: 'claude-haiku-test' }, {}]
    }), [{ id: 'claude-sonnet-test' }, { id: 'claude-haiku-test' }]);
});

test('stores only a validated provider, endpoint, and model selection', () => {
    const values = new Map();
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value)
    };
    const selection = saveAIModelSelection(storage, 'openai-compatible', 'https://api.example.test/v1/', ' gpt-test ');

    assert.deepEqual(selection, {
        provider: 'openai-compatible',
        endpoint: 'https://api.example.test/v1',
        model: 'gpt-test'
    });
    assert.deepEqual(readAIModelSelection(storage), selection);
    assert.equal(values.get(aiModelSelectionStorageKey), JSON.stringify(selection));
    assert.throws(() => saveAIModelSelection(storage, 'openai-compatible', 'http://api.example.test/v1', 'gpt-test'), /require HTTPS/);
    assert.deepEqual(saveAIModelSelection(storage, 'gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'), {
        provider: 'gemini',
        endpoint: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash'
    });
    assert.deepEqual(saveAIModelSelection(storage, 'anthropic', 'https://api.anthropic.com/v1', 'claude-test'), {
        provider: 'anthropic',
        endpoint: 'https://api.anthropic.com/v1',
        model: 'claude-test'
    });

    storage.setItem(aiModelSelectionStorageKey, JSON.stringify({ ...selection, apiKey: 'secret' }));
    assert.throws(() => readAIModelSelection(storage), /invalid shape/);
});

test('scopes AI credentials to the workspace, provider, and endpoint', () => {
    assert.equal(
        aiCredentialAccount('C:\\Work\\Project', 'openai-compatible', 'https://api.example.test/v1/'),
        'NEXCODE.AI:C%3A%5CWork%5CProject:openai-compatible:https%3A%2F%2Fapi.example.test%2Fv1'
    );
    assert.throws(() => aiCredentialAccount('', 'gemini', 'https://generativelanguage.googleapis.com/v1beta'), /Open a workspace/);
    assert.throws(() => aiCredentialAccount('C:\\Work', 'anthropic', 'http://api.example.test/v1'), /require HTTPS/);
    assert.throws(() => aiCredentialAccount('C:\\Work', 'openai-compatible', 'https://user:pass@api.example.test/v1'), /without embedded credentials/);
});

test('extracts supported Ollama and OpenAI-compatible response content', () => {
    assert.equal(extractChatContent('ollama', { message: { content: ' plan ' } }), 'plan');
    assert.equal(extractChatContent('openai-compatible', { choices: [{ message: { content: ' plan ' } }] }), 'plan');
    assert.equal(extractChatContent('openai-compatible', { choices: [] }), undefined);
    assert.equal(extractChatContent('gemini', {
        candidates: [{ content: { parts: [{ text: ' plan ' }, { text: 'content ' }] } }]
    }), 'plan content');
    assert.equal(extractChatContent('anthropic', {
        content: [{ type: 'text', text: ' plan ' }, { type: 'tool_use', id: 'tool' }, { type: 'text', text: 'content ' }]
    }), 'plan content');
});

test('decodes fragmented OpenAI SSE events and preserves UTF-8 token boundaries', async () => {
    const encoder = new TextEncoder();
    const chunks = [
        encoder.encode('data: {"choices":[{"delta":{"content":"Hello '),
        encoder.encode('🌌').slice(0, 2),
        encoder.encode('🌌').slice(2),
        encoder.encode('"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"!"}}]}\r\n\r\ndata: [DONE]\r\n\r\n')
    ];
    const body = new ReadableStream({
        start(controller) {
            chunks.forEach(chunk => controller.enqueue(chunk));
            controller.close();
        }
    });
    const output = [];
    for await (const content of streamChatContent('openai-compatible', body)) {
        output.push(content);
    }

    assert.deepEqual(output, ['Hello 🌌', '!']);
});

test('decodes Ollama newline-delimited chunks and rejects malformed streaming JSON', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode('{"message":{"content":"Hello"}}\n'));
            controller.enqueue(encoder.encode('{"message":{"content":" world"}}\n{"done":true}'));
            controller.close();
        }
    });
    const output = [];
    for await (const content of streamChatContent('ollama', body)) {
        output.push(content);
    }
    assert.deepEqual(output, ['Hello', ' world']);

    const malformed = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode('data: {not-json}\n\n'));
            controller.close();
        }
    });
    await assert.rejects(async () => {
        for await (const _content of streamChatContent('openai-compatible', malformed)) {
            void _content;
        }
    }, /invalid streaming JSON chunk/);
});

test('decodes Gemini server-sent events without treating provider metadata as text', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Hello "},{"text":"Gemini"}]}}]}\n\n'));
            controller.close();
        }
    });
    const output = [];
    for await (const content of streamChatContent('gemini', body)) {
        output.push(content);
    }
    assert.deepEqual(output, ['Hello Gemini']);
});

test('decodes Anthropic text deltas from server-sent events', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(encoder.encode('event: content_block_delta\n'));
            controller.enqueue(encoder.encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello Claude"}}\n\n'));
            controller.close();
        }
    });
    const output = [];
    for await (const content of streamChatContent('anthropic', body)) {
        output.push(content);
    }
    assert.deepEqual(output, ['Hello Claude']);
});
