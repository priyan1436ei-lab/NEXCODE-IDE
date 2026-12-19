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
