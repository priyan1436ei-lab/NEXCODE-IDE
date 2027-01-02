import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WorkspaceEditServiceImpl } from '../nexcode/lib/node/workspace-edit-service.js';
import { AGENT_UNDO_TTL_MS } from '../nexcode/lib/common/workspace-edit-service.js';

test('previews, guards stale edits, and applies an explicitly approved file change', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'));
    const filePath = path.join(workspace, 'src', 'app.txt');
    await writeFile(filePath, 'before\n');

    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(workspace, 'src/app.txt', 'proposed\n');
    assert.equal(preview.originalContent, 'before\n');
    await writeFile(filePath, 'changed after preview\n');
    await assert.rejects(service.applyFile(workspace, preview, true), /changed after review/);
    assert.equal(await readFile(filePath, 'utf8'), 'changed after preview\n');

    const freshPreview = await service.previewFile(workspace, 'src/app.txt', 'approved\n');
    await assert.rejects(service.applyFile(workspace, freshPreview, false), /explicit approval/);
    assert.equal(await readFile(filePath, 'utf8'), 'changed after preview\n');
    await service.applyFile(workspace, freshPreview, true);
    assert.equal(await readFile(filePath, 'utf8'), 'approved\n');
});

test('creates a new file only under an existing workspace directory', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-new-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'));

    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(workspace, 'src/new.txt', 'new content\n');
    assert.equal(preview.originalSha256, null);
    await service.applyFile(workspace, preview, true);
    assert.equal(await readFile(path.join(workspace, 'src/new.txt'), 'utf8'), 'new content\n');
});

test('previews and applies multiple files only when every reviewed snapshot is current', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-batch-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'));
    await writeFile(path.join(workspace, 'src/first.txt'), 'first original\n');
    await writeFile(path.join(workspace, 'src/second.txt'), 'second original\n');

    const service = new WorkspaceEditServiceImpl();
    const edits = [
        { path: 'src/first.txt', content: 'first proposed\n' },
        { path: 'src/second.txt', content: 'second proposed\n' }
    ];
    const stalePreviews = await service.previewFiles(workspace, edits);
    await writeFile(path.join(workspace, 'src/second.txt'), 'changed after review\n');
    await assert.rejects(service.applyFiles(workspace, stalePreviews, true), /changed after review/);
    assert.equal(await readFile(path.join(workspace, 'src/first.txt'), 'utf8'), 'first original\n');
    assert.equal(await readFile(path.join(workspace, 'src/second.txt'), 'utf8'), 'changed after review\n');

    const currentPreviews = await service.previewFiles(workspace, edits);
    await assert.rejects(service.applyFiles(workspace, currentPreviews, false), /explicit approval/);
    await assert.rejects(service.previewFiles(workspace, [
        edits[0],
        { path: 'src/first.txt', content: 'duplicate\n' }
    ]), /same file more than once/);
    await service.applyFiles(workspace, currentPreviews, true);
    assert.equal(await readFile(path.join(workspace, 'src/first.txt'), 'utf8'), 'first proposed\n');
    assert.equal(await readFile(path.join(workspace, 'src/second.txt'), 'utf8'), 'second proposed\n');
});

test('undo restores replaced files and removes files created by the applied Agent change', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-undo-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'));
    await writeFile(path.join(workspace, 'src/existing.txt'), 'original\n');

    const service = new WorkspaceEditServiceImpl();
    const previews = await service.previewFiles(workspace, [
        { path: 'src/existing.txt', content: 'updated\n' },
        { path: 'src/created.txt', content: 'new file\n' }
    ]);
    await service.applyFiles(workspace, previews, true);
    assert.equal(await readFile(path.join(workspace, 'src/existing.txt'), 'utf8'), 'updated\n');
    assert.equal(await readFile(path.join(workspace, 'src/created.txt'), 'utf8'), 'new file\n');

    await assert.rejects(service.undoFiles(workspace, previews, false), /explicit approval/);
    await service.undoFiles(workspace, previews, true);
    assert.equal(await readFile(path.join(workspace, 'src/existing.txt'), 'utf8'), 'original\n');
    await assert.rejects(readFile(path.join(workspace, 'src/created.txt')), { code: 'ENOENT' });
    await assert.rejects(service.undoFiles(workspace, previews, true), /No current applied Agent change/);
});

test('Agent undo refuses to overwrite an external edit made after the applied change', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-undo-stale-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const file = path.join(workspace, 'file.txt');
    await writeFile(file, 'original\n');
    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(workspace, 'file.txt', 'agent version\n');
    await service.applyFile(workspace, preview, true);
    await writeFile(file, 'newer user edit\n');

    await assert.rejects(service.undoFiles(workspace, [preview], true), /File changed after the Agent edit/);
    assert.equal(await readFile(file, 'utf8'), 'newer user edit\n');
});

test('Agent undo expires at the server-issued deadline', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-undo-expiry-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const file = path.join(workspace, 'file.txt');
    await writeFile(file, 'original\n');
    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(workspace, 'file.txt', 'agent version\n');
    const expiresAt = await service.applyFile(workspace, preview, true);
    assert.ok(expiresAt > Date.now());
    assert.ok(expiresAt <= Date.now() + AGENT_UNDO_TTL_MS);

    const realNow = Date.now;
    try {
        Date.now = () => expiresAt;
        await assert.rejects(service.undoFiles(workspace, [preview], true), /No current applied Agent change/);
    } finally {
        Date.now = realNow;
    }
    assert.equal(await readFile(file, 'utf8'), 'agent version\n');
});

test('rejects traversal, protected metadata, symlinks, and oversized edits', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-workspace-edit-safe-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'));
    const outsideDirectory = path.join(workspace, 'outside-dir');
    const outsidePath = path.join(outsideDirectory, 'outside.txt');
    const linkPath = path.join(workspace, 'src', 'linked-dir');
    await mkdir(outsideDirectory);
    await writeFile(outsidePath, 'outside\n');
    await symlink(outsideDirectory, linkPath, 'junction');

    const service = new WorkspaceEditServiceImpl();
    await assert.rejects(service.previewFile(workspace, '../outside.txt', 'overwrite\n'), /invalid or protected/);
    await assert.rejects(service.previewFile(workspace, '.nexcode/evidence.json', '{}'), /invalid or protected/);
    await assert.rejects(service.previewFile(workspace, 'src/alternate:stream.txt', 'overwrite\n'), /invalid or protected/);
    await assert.rejects(service.previewFile(workspace, 'src/linked-dir/outside.txt', 'overwrite\n'), /symbolic link/);
    await assert.rejects(service.previewFile(workspace, 'src/large.txt', 'x'.repeat(1024 * 1024 + 1)), /1 MiB/);
    await assert.rejects(service.previewFile(workspace, 'src/binary.txt', 'text\0binary'), /text files only/);
    await assert.rejects(service.applyFiles(workspace, [{
        path: 'src/forged.txt',
        originalContent: 'forged',
        proposedContent: 'overwrite\n',
        originalSha256: 'not-a-real-hash'
    }], true), /snapshot is invalid/);
    assert.equal(await readFile(outsidePath, 'utf8'), 'outside\n');
});

test('server-issued reviews bind exact content and workspace and cannot be replayed', async t => {
    const a = await mkdtemp(path.join(os.tmpdir(), 'nexcode-review-a-'));
    const b = await mkdtemp(path.join(os.tmpdir(), 'nexcode-review-b-'));
    t.after(async () => { await rm(a, { recursive: true, force: true }); await rm(b, { recursive: true, force: true }); });
    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(a, 'new.txt', 'reviewed');
    await assert.rejects(service.applyFile(b, preview, true), /server-issued review/);
    await assert.rejects(service.applyFile(a, { ...preview, proposedContent: 'tampered' }, true), /server-issued review/);
    await assert.rejects(service.previewFile(a, '.env.local', 'secret'), /protected/);
    await assert.rejects(service.previewFile(a, 'private.pem', 'secret'), /protected/);
    await service.applyFile(a, preview, true);
    assert.equal(await readFile(path.join(a, 'new.txt'), 'utf8'), 'reviewed');
    await rm(path.join(a, 'new.txt'));
    await assert.rejects(service.applyFile(a, preview, true), /server-issued review/);
});

test('competing agent edits cannot both overwrite the same snapshot', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-edit-lock-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await writeFile(path.join(root, 'file.txt'), 'initial');
    const service = new WorkspaceEditServiceImpl();
    const first = await service.previewFile(root, 'file.txt', 'first');
    const second = await service.previewFile(root, 'file.txt', 'second');
    const results = await Promise.allSettled([
        service.applyFile(root, first, true), service.applyFile(root, second, true)
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.ok(['first', 'second'].includes(await readFile(path.join(root, 'file.txt'), 'utf8')));
});

import { sandboxConfig } from '../nexcode/lib/node/windows-sandbox.js';
test('offline sandbox only maps a read-only input and never uses a proposed command', () => {
    const xml = sandboxConfig('C:\\Users\\A&B\\Temp\\input', 'mjs');
    assert.match(xml, /A&amp;B/);
    assert.match(xml, /<ReadOnly>true<\/ReadOnly>/);
    assert.equal(xml.match(/<HostFolder>/g).length, 1);
    for (const tag of ['Networking','ClipboardRedirection','AudioInput','VideoInput','PrinterRedirection','VGpu'])
        assert.ok(xml.includes('<' + tag + '>Disable</' + tag + '>'));
    assert.throws(() => sandboxConfig('C:\\input','js & whoami'));
    assert.throws(() => sandboxConfig('\\\\share\\input','js'));
});
test('sandbox requires exact live single edit and explicit approval', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nx-sandbox-'));
    t.after(() => rm(root, {recursive:true,force:true}));
    const service = new WorkspaceEditServiceImpl();
    const preview = await service.previewFile(root, 'proposal.js', 'console.log(42)');
    await assert.rejects(service.sandboxProposal(root, preview, false), /approval/);
    await assert.rejects(service.sandboxProposal(root, {...preview, proposedContent:'changed'}, true), /fresh matching/);
    if (process.platform !== 'win32') await assert.rejects(service.sandboxProposal(root, preview, true), /No host fallback/);
});
