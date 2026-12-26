import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, mkdir, symlink, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CheckpointServiceImpl } from '../nexcode/lib/node/checkpoint-service.js';

test('creates and restores a workspace checkpoint', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-checkpoint-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await writeFile(path.join(workspace, 'src/app.txt'), 'before');

    const service = new CheckpointServiceImpl();
    const checkpoint = await service.createCheckpoint(workspace, 'before-agent');
    await writeFile(path.join(workspace, 'src/app.txt'), 'after');
    await service.restoreCheckpoint(workspace, checkpoint.id);

    assert.equal(await readFile(path.join(workspace, 'src/app.txt'), 'utf8'), 'before');
    assert.equal((await service.listCheckpoints(workspace))[0].id, 'before-agent');
});

test('does not copy symbolic links into checkpoints', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-checkpoint-link-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await mkdir(path.join(workspace, 'outside-dir'), { recursive: true });
    await writeFile(path.join(workspace, 'outside-dir/outside.txt'), 'outside');
    await symlink(path.join(workspace, 'outside-dir'), path.join(workspace, 'linked-dir'), 'junction');

    const service = new CheckpointServiceImpl();
    const checkpoint = await service.createCheckpoint(workspace, 'link-safe');
    const entries = await readdir(checkpoint.path);
    assert.equal(entries.includes('linked-dir'), false);
    assert.equal(await readFile(path.join(workspace, 'outside-dir/outside.txt'), 'utf8'), 'outside');
});

test('skips nested links and refuses overwritten or symlink-backed checkpoints', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-checkpoint-nested-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'outside');
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'must stay outside');
    await symlink(outside, path.join(workspace, 'src/linked'), 'junction');
    const service = new CheckpointServiceImpl();
    const checkpoint = await service.createCheckpoint(workspace, 'first');
    assert.deepEqual(await readdir(path.join(checkpoint.path, 'src')), []);
    await assert.rejects(service.createCheckpoint(workspace, 'first'), /already exists/);
    await symlink(outside, path.join(checkpoint.path, 'src/forged'), 'junction');
    await assert.rejects(service.restoreCheckpoint(workspace, 'first'), /Unsafe symbolic link/);
    assert.equal(await readFile(path.join(outside, 'secret.txt'), 'utf8'), 'must stay outside');
});

test('preflight refuses restoring through an existing junction', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-checkpoint-destination-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = path.join(root, 'workspace');
    const outside = path.join(root, 'outside');
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await mkdir(outside);
    await writeFile(path.join(workspace, 'src/app.txt'), 'original');
    await writeFile(path.join(outside, 'app.txt'), 'outside');
    const service = new CheckpointServiceImpl();
    await service.createCheckpoint(workspace, 'before');
    await rm(path.join(workspace, 'src'), { recursive: true });
    await symlink(outside, path.join(workspace, 'src'), 'junction');
    await assert.rejects(service.restoreCheckpoint(workspace, 'before'), /Unsafe checkpoint restore destination/);
    assert.equal(await readFile(path.join(outside, 'app.txt'), 'utf8'), 'outside');
});

test('Restore Latest respects creation order across manual and agent checkpoints', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'checkpoint order '));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const service = new CheckpointServiceImpl();
    const file = path.join(workspace, 'data.txt');
    await writeFile(file, 'older');
    const first = await service.createCheckpoint(workspace, 'checkpoint-100');
    await writeFile(file, 'newer');
    const second = await service.createCheckpoint(workspace, 'agent-200');
    await writeFile(file, 'modified');
    const ordered = await service.listCheckpoints(workspace);
    assert.deepEqual(ordered, [first, second]);
    const backup = await service.createCheckpoint(workspace, 'recovery-300');
    await service.restoreCheckpoint(workspace, ordered.at(-1).id);
    assert.equal(await readFile(file, 'utf8'), 'newer');
    assert.equal((await service.listCheckpoints(workspace)).at(-1).id, backup.id);
    await service.restoreCheckpoint(workspace, backup.id);
    assert.equal(await readFile(file, 'utf8'), 'modified');
});
