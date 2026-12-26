import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SecurityAuditTrail } from '../nexcode/lib/node/security-audit.js';
import { WorkspaceEditServiceImpl } from '../nexcode/lib/node/workspace-edit-service.js';

test('audit persists successful and rejected edits without paths or source text', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-audit-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const storage = path.join(root, 'audit');
    const workspace = path.join(root, 'workspace');
    await mkdir(workspace);
    const audit = SecurityAuditTrail.forTest(storage);
    const edits = new WorkspaceEditServiceImpl(audit);
    const preview = await edits.previewFile(workspace, 'private-name.txt', 'synthetic-secret-value');
    await assert.rejects(edits.applyFile(workspace, preview, false), /explicit approval/);
    await edits.applyFile(workspace, preview, true);
    const history = await SecurityAuditTrail.forTest(storage).recent();
    assert.deepEqual(history.map(event => event.outcome), ['succeeded','started','rejected','started']);
    assert.equal(history[0].operationId, history[1].operationId);
    assert.notEqual(history[0].operationId, history[2].operationId);
    const text = await readFile(path.join(storage, 'events.jsonl'), 'utf8');
    assert.ok(!text.includes('private-name') && !text.includes('synthetic-secret') && !text.includes(workspace));
});
test('audit rejects a symlinked storage directory before writing', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-audit-link-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'outside'));
    await symlink(path.join(root, 'outside'), path.join(root, 'audit'), 'junction');
    const audit = SecurityAuditTrail.forTest(path.join(root, 'audit'));
    await assert.rejects(audit.record(audit.operationId(), 'agent-edit', 'started'), /Unsafe audit/);
});
