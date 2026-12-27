import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SecurityServiceImpl } from '../nexcode/lib/node/security-service.js';

test('scans secret patterns without returning matched values', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-security-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await writeFile(path.join(workspace, 'src/config.txt'),
        ['api_key = abcdefghijklmnopqrstuvwxyz', 'password = "very-secret-value"', ''].join('\n'));

    const findings = await new SecurityServiceImpl().scanSecrets(workspace);
    assert.equal(findings.length, 2);
    assert.deepEqual(findings.map(finding => finding.rule).sort(), ['api-key', 'password']);
    assert.ok(findings.every(finding => !('value' in finding)));
    assert.ok(findings.every(finding => finding.file === 'src/config.txt'));
});

import { readNetworkMode } from '../nexcode/lib/node/managed-network.js';
import { enforceNetworkMode } from '../nexcode/lib/common/managed-network.js';

test('managed network policy reloads per request and rejects invalid or unsafe configurations', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-network-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'policy.json');
    assert.equal(await readNetworkMode(file), 'unmanaged');
    assert.equal(await readNetworkMode(dir), 'deny');
    await writeFile(file, '\uFEFF{"mode":"local-only"}');
    assert.equal(await readNetworkMode(file), 'local-only');
    for (const invalid of ['{"mode":"deny"}', '{"mode":"unmanaged"}', '{"mode":"local-only","extra":1}', 'not json', ' '.repeat(5000)]) {
        await writeFile(file, invalid);
        assert.equal(await readNetworkMode(file), 'deny');
    }
});

test('managed local-only accepts only HTTP(S) numeric loopback and deny blocks even local providers', () => {
    for (const local of ['http://127.0.0.1:11434/api/chat', 'https://[::1]:4000/models']) {
        enforceNetworkMode('local-only', local);
        assert.throws(() => enforceNetworkMode('deny', local));
    }
    for (const remote of ['https://localhost', 'https://127.0.0.1.example.org', 'https://127.0.0.1@example.org',
        'https://example.org', 'file://127.0.0.1/a', 'http://user@127.0.0.1']) {
        assert.throws(() => enforceNetworkMode('local-only', remote));
    }
    assert.throws(() => enforceNetworkMode(undefined, 'https://example.org'));
    enforceNetworkMode('unmanaged', 'https://example.org');
});

import { allowWorkbenchRequest } from '../nexcode/lib/common/managed-network.js';
test('managed desktop keeps local Theia resources and blocks remote network destinations', () => {
    for (const url of ['file:///app/index.html', 'ws://localhost:3000/services', 'http://127.0.0.1', 'https://[::1]:9443']) {
        assert.equal(allowWorkbenchRequest(url), true);
    }
    for (const url of ['https://example.org', 'https://localhost.example.org', 'wss://remote.example', 'https://example.org@localhost', 'invalid']) {
        assert.equal(allowWorkbenchRequest(url), false);
    }
});
