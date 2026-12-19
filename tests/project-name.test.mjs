import assert from 'node:assert/strict';
import test from 'node:test';
import projectNameModule from '../nexcode/lib/browser/project-name.js';

const { getProjectNameValidationError } = projectNameModule;

test('accepts ordinary Windows folder names', () => {
    assert.equal(getProjectNameValidationError('nexcode-demo'), undefined);
    assert.equal(getProjectNameValidationError('My project 2026'), undefined);
});

test('rejects empty names, path traversal, and separators', () => {
    for (const name of ['', '   ', '.', '..', '../outside', 'folder\\child']) {
        assert.ok(getProjectNameValidationError(name), `Expected "${name}" to be rejected`);
    }
});

test('rejects Windows-reserved names and invalid trailing characters', () => {
    for (const name of ['CON', 'nul.txt', 'CONIN$', 'CONOUT$', 'project.', 'project ']) {
        assert.ok(getProjectNameValidationError(name), `Expected "${name}" to be rejected`);
    }
});

test('rejects names longer than a Windows path segment', () => {
    assert.match(getProjectNameValidationError('a'.repeat(256)) ?? '', /255 characters/);
});
