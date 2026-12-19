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
