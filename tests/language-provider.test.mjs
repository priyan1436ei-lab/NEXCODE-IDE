import assert from 'node:assert/strict';
import test from 'node:test';
import { initialLanguageSupport } from '../nexcode/lib/browser/language-support.js';
import { providerCapabilities } from '../nexcode/lib/browser/provider-capabilities.js';

test('publishes an explicit initial language support matrix', () => {
    const typescript = initialLanguageSupport.find(entry => entry.language === 'TypeScript');
    assert.deepEqual(typescript?.extensions, ['.ts', '.tsx']);
    assert.equal(typescript?.lsp, 'planned');
    assert.equal(typescript?.dap, 'planned');
});

test('publishes provider capabilities without assuming feature parity', () => {
    const ollama = providerCapabilities.find(provider => provider.id === 'ollama');
    const compatible = providerCapabilities.find(provider => provider.id === 'openai-compatible');
    const gemini = providerCapabilities.find(provider => provider.id === 'gemini');
    const anthropic = providerCapabilities.find(provider => provider.id === 'anthropic');
    assert.equal(ollama?.local, true);
    assert.equal(ollama?.streaming, true);
    assert.equal(compatible?.toolCalling, false);
    assert.equal(compatible?.streaming, true);
    assert.equal(gemini?.local, false);
    assert.equal(gemini?.streaming, true);
    assert.equal(anthropic?.local, false);
    assert.equal(anthropic?.streaming, true);
});
