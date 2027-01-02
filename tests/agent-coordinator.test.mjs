import assert from 'node:assert/strict';
import test from 'node:test';
import {
    canResumeCoordinatedPlan,
    coordinatedAgentRoles,
    formatCoordinatedRoleResult,
    isProtectedAgentContextPath,
    MAX_AGENT_CONTEXT_BYTES,
    MAX_AGENT_TASK_LENGTH,
    matchesCoordinatedPlanContext,
    parseCoordinatedRoleOutput,
    sumCompleteProviderUsage,
    validateAgentSourceContext,
    validateAgentTask
} from '../nexcode/lib/common/agent-coordinator.js';
import { AIProviderHttpError } from '../nexcode/lib/common/ai-provider-client.js';

test('coordinator resumes transient provider failures but not terminal HTTP responses', () => {
    assert.equal(canResumeCoordinatedPlan(new AIProviderHttpError('Provider', 429)), true);
    assert.equal(canResumeCoordinatedPlan(new AIProviderHttpError('Provider', 503)), true);
    assert.equal(canResumeCoordinatedPlan(new AIProviderHttpError('Provider', 401)), false);
    assert.equal(canResumeCoordinatedPlan(new AIProviderHttpError('Provider', 400)), false);
    assert.equal(canResumeCoordinatedPlan(new Error('Network connection lost.')), true);
});

test('coordinator totals usage only when all roles provide complete counts', () => {
    assert.deepEqual(sumCompleteProviderUsage([
        { inputTokens: 10, outputTokens: 5 },
        { inputTokens: 20, outputTokens: 7 }
    ]), { inputTokens: 30, outputTokens: 12, totalTokens: 42 });
    assert.deepEqual(sumCompleteProviderUsage([
        { totalTokens: 15 },
        { totalTokens: 9 }
    ]), { totalTokens: 24 });
    assert.equal(sumCompleteProviderUsage([{ inputTokens: 10 }, undefined]), undefined);
    assert.equal(sumCompleteProviderUsage([{ inputTokens: 10 }, { outputTokens: 3 }]), undefined);
});

test('agent tasks must be nonempty and fit the provider request limit', () => {
    assert.equal(validateAgentTask('  \n'), 'Enter an Agent task.');
    assert.equal(validateAgentTask('a'.repeat(MAX_AGENT_TASK_LENGTH)), undefined);
    assert.equal(
        validateAgentTask('a'.repeat(MAX_AGENT_TASK_LENGTH + 1)),
        `Agent tasks are limited to ${MAX_AGENT_TASK_LENGTH} characters.`
    );
});

test('active editor context is bounded by UTF-8 bytes', () => {
    assert.equal(validateAgentSourceContext('a'.repeat(MAX_AGENT_CONTEXT_BYTES)), undefined);
    assert.equal(
        validateAgentSourceContext('a'.repeat(MAX_AGENT_CONTEXT_BYTES + 1)),
        `Active editor context exceeds the ${MAX_AGENT_CONTEXT_BYTES}-byte limit.`
    );
    assert.equal(validateAgentSourceContext('😀'.repeat(MAX_AGENT_CONTEXT_BYTES / 4)), undefined);
});

test('active editor context refuses protected and credential paths', () => {
    for (const path of ['.env', '.env.local', '.ssh/id_ed25519', '.aws/credentials',
        '.npmrc', '.netrc', 'private.pem', 'private.key', 'vault.kdbx',
        '.git/config', '.nexcode/state.json', 'node_modules/pkg/index.js']) {
        assert.equal(isProtectedAgentContextPath(path), true, `${path} must not be shared as active context`);
    }
    for (const path of ['src/agent.ts', 'docs/README.md', 'src/components/.gitignore']) {
        assert.equal(isProtectedAgentContextPath(path), false, `${path} is ordinary project context`);
    }
});

test('coordinated progress resumes only for the exact workspace and request context', () => {
    const context = {
        sessionKey: 'file:///workspace/project',
        provider: 'ollama',
        endpoint: 'http://127.0.0.1:11434',
        model: 'qwen2.5-coder:7b',
        task: 'Review the proposed change.',
        sourcePath: 'src/main.ts',
        sourceContent: 'export const value = 1;'
    };
    const progress = {
        ...context,
        results: [{
            role: 'architect',
            summary: 'Check the module boundaries.',
            findings: [],
            risks: [],
            nextSteps: []
        }]
    };

    assert.deepEqual(coordinatedAgentRoles, ['architect', 'developer', 'testing', 'security', 'reviewer']);
    assert.equal(matchesCoordinatedPlanContext(progress, context), true);
    assert.equal(matchesCoordinatedPlanContext(undefined, context), false);
    for (const key of Object.keys(context)) {
        assert.equal(matchesCoordinatedPlanContext(progress, {
            ...context,
            [key]: `${context[key]}-changed`
        }), false, `${key} changes must invalidate prior role results`);
    }
    assert.equal(matchesCoordinatedPlanContext(progress, {
        ...context,
        sourceContent: 'export const value = 2;'
    }), false, 'active editor edits must invalidate saved role results');
});

test('coordinated role output enforces its JSON shape and renders typed findings', () => {
    const result = parseCoordinatedRoleOutput('testing', JSON.stringify({
        schemaVersion: 1,
        summary: 'Add a regression test for stale work.',
        findings: ['Cover task edits and workspace switches.'],
        risks: [],
        nextSteps: ['Run the focused suite.']
    }));

    assert.deepEqual(result, {
        role: 'testing',
        summary: 'Add a regression test for stale work.',
        findings: ['Cover task edits and workspace switches.'],
        risks: [],
        nextSteps: ['Run the focused suite.']
    });
    assert.equal(
        formatCoordinatedRoleResult(result),
        'Testing\nAdd a regression test for stale work.\n\nFindings:\n- Cover task edits and workspace switches.\n\nNext steps:\n- Run the focused suite.\n\n'
    );
    assert.throws(() => parseCoordinatedRoleOutput('developer', 'not json'), /invalid JSON/);
    assert.throws(() => parseCoordinatedRoleOutput('developer', JSON.stringify({
        schemaVersion: 2,
        summary: 'Unsupported contract versions are refused.',
        findings: [],
        risks: [],
        nextSteps: []
    })), /invalid result/);
    assert.throws(() => parseCoordinatedRoleOutput('developer', JSON.stringify({
        schemaVersion: 1,
        summary: 'Unrecognized fields are refused.',
        findings: [],
        risks: [],
        nextSteps: [],
        command: 'not allowed'
    })), /invalid result/);
    assert.throws(() => parseCoordinatedRoleOutput('developer', JSON.stringify({
        schemaVersion: 1,
        summary: 'The result shape is wrong.',
        findings: 'expected an array',
        risks: [],
        nextSteps: []
    })), /invalid result/);
});
