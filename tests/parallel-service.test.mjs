import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { ParallelServiceImpl } from '../nexcode/lib/node/parallel-service.js';

const execFileAsync = promisify(execFile);

async function createGitWorkspace(prefix) {
    const workspace = await mkdtemp(path.join(os.tmpdir(), prefix));
    await mkdir(path.join(workspace, 'test'), { recursive: true });
    await writeFile(path.join(workspace, 'test/reality.test.js'), "const test = require('node:test'); test('fixture', () => {});\n");
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'fixture'], { cwd: workspace });
    return workspace;
}

test('creates isolated Git worktrees and runs the shared test command', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-');
    t.after(() => rm(workspace, { recursive: true, force: true }));

    const service = new ParallelServiceImpl();
    const results = await service.createRealities(workspace, ['implementation-a', 'implementation-b'], 'test/reality.test.js');

    assert.equal(results.length, 2);
    assert.deepEqual(results.map(result => result.exitCode), [0, 0]);
    assert.deepEqual(results.map(result => result.name), ['implementation-a', 'implementation-b']);
    assert.ok(results.every(result => result.path.startsWith(path.join(realpathSync.native(workspace), '.nexcode', 'realities'))));
    assert.ok(results.every(result => result.durationMs >= 0));
    assert.ok(results.every(result => /^[a-f0-9]{40,64}$/.test(result.revision)));
    assert.equal(new Set(results.map(result => result.revision)).size, 1);
    assert.deepEqual(results[0].command, ['node', '--test', '--', 'test/reality.test.js']);
    assert.deepEqual(results[0].environment, {
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch
    });
});

test('preserves previous reality worktrees and their experimental changes on rerun', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-retain-');
    t.after(() => rm(workspace, { recursive: true, force: true }));

    const service = new ParallelServiceImpl();
    const firstRun = await service.createRealities(workspace, ['implementation-a', 'implementation-b'], 'test/reality.test.js');
    const experimentPath = path.join(firstRun[0].path, 'experiment.txt');
    await writeFile(experimentPath, 'keep this experiment\n');

    const secondRun = await service.createRealities(workspace, ['implementation-a', 'implementation-b'], 'test/reality.test.js');

    assert.notEqual(firstRun[0].path, secondRun[0].path);
    assert.equal(await readFile(experimentPath, 'utf8'), 'keep this experiment\n');
    assert.deepEqual(secondRun.map(result => result.exitCode), [0, 0]);
});

test('validates all reality names before creating any worktree', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-invalid-');
    t.after(() => rm(workspace, { recursive: true, force: true }));

    const service = new ParallelServiceImpl();
    await assert.rejects(
        service.createRealities(workspace, ['valid-name', 'invalid name'], 'test/reality.test.js'),
        /Reality names must be short alphanumeric names/
    );
    await assert.rejects(
        service.createRealities(workspace, ['duplicate', 'duplicate'], 'test/reality.test.js'),
        /Reality names must be unique/
    );

    const worktrees = await execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd: workspace });
    assert.equal((worktrees.stdout.match(/^worktree /gm) ?? []).length, 1);
});

test('lists and removes a selected clean reality worktree', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-clean-remove-');
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const service = new ParallelServiceImpl();
    const [created] = await service.createRealities(workspace, ['clean-reality'], 'test/reality.test.js');

    assert.deepEqual(await service.listRealities(workspace), [{ name: 'clean-reality', path: created.path }]);
    await service.removeReality(workspace, created.path);

    assert.deepEqual(await service.listRealities(workspace), []);
    const worktrees = await execFileAsync('git', ['worktree', 'list', '--porcelain'], { cwd: workspace });
    assert.equal((worktrees.stdout.match(/^worktree /gm) ?? []).length, 1);
});

test('refuses to remove a reality with uncommitted changes', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-dirty-remove-');
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const service = new ParallelServiceImpl();
    const [created] = await service.createRealities(workspace, ['dirty-reality'], 'test/reality.test.js');
    const testPath = path.join(created.path, 'test/reality.test.js');
    await writeFile(testPath, 'uncommitted experiment\n');

    await assert.rejects(service.removeReality(workspace, created.path));
    assert.equal(await readFile(testPath, 'utf8'), 'uncommitted experiment\n');
    assert.deepEqual((await service.listRealities(workspace)).map(reality => reality.path), [created.path]);
});

test('rejects removal paths outside the registered reality worktrees', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-remove-guard-');
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const service = new ParallelServiceImpl();
    const [created] = await service.createRealities(workspace, ['guarded-reality'], 'test/reality.test.js');
    const unrelated = path.join(workspace, 'unrelated');
    await mkdir(unrelated);
    await writeFile(path.join(unrelated, 'keep.txt'), 'preserve\n');

    await assert.rejects(service.removeReality(workspace, unrelated), /Only worktrees under \.nexcode\/realities/);
    await assert.rejects(service.removeReality(workspace, path.dirname(created.path)), /not a registered NEXCODE reality/);
    assert.equal(await readFile(path.join(unrelated, 'keep.txt'), 'utf8'), 'preserve\n');
});

test('recompares edited worktrees and reports different test input hashes', async t => {
    const workspace = await createGitWorkspace('nexcode-parallel-recompare-');
    t.after(() => rm(workspace, { recursive: true, force: true }));
    const service = new ParallelServiceImpl();
    const created = await service.createRealities(workspace, ['a', 'b'], 'test/reality.test.js');
    await writeFile(path.join(created[1].path, 'test/reality.test.js'), "require('node:test')('fixture', () => { throw Error('different experiment'); });");
    const results = await service.compareRealities(workspace, created.map(item => item.path), 'test/reality.test.js');
    assert.deepEqual(results.map(item => item.exitCode), [0, 1]);
    assert.notEqual(results[0].testSha256, results[1].testSha256);
    await assert.rejects(service.compareRealities(workspace, [workspace, created[0].path], 'test/reality.test.js'), /registered reality/);
    await assert.rejects(service.createRealities(workspace, ['a'], '--help'), /workspace-relative/);
});

test('canonicalizes workspace aliases and handles spaces and Unicode worktree roots', async t => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'nexcode-reality-alias-'));
    const workspace = await createGitWorkspace('nexcode realités space-');
    t.after(() => Promise.all([rm(parent, { recursive: true, force: true }), rm(workspace, { recursive: true, force: true })]));
    const alias = path.join(parent, 'alias');
    const { symlink } = await import('node:fs/promises');
    await symlink(workspace, alias, 'junction');
    const service = new ParallelServiceImpl();
    const [a,b] = await service.createRealities(alias, ['first', 'second'], 'test/reality.test.js');
    const found = await service.listRealities(workspace);
    assert.deepEqual(new Set(found.map(item => item.path)), new Set([a.path,b.path]));
    const aAlias = path.join(alias, path.relative(realpathSync.native(workspace), a.path));
    const compared = await service.compareRealities(alias, [aAlias,b.path], 'test/reality.test.js');
    assert.deepEqual(compared.map(item => item.exitCode), [0,0]);
    await service.removeReality(alias, aAlias);
    assert.equal((await service.listRealities(workspace)).length, 1);
});

test('reality test children cannot inherit arbitrary parent credentials', async t => {
    const workspace = await createGitWorkspace('nexcode-reality-env-');
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await writeFile(path.join(workspace, 'test/reality.test.js'),
        "const test = require('node:test'); const assert = require('node:assert/strict'); test('filtered', () => assert.equal(process.env.NEXCODE_SYNTHETIC_SECRET, undefined));");
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'env fixture'], { cwd: workspace });
    const previous = process.env.NEXCODE_SYNTHETIC_SECRET;
    process.env.NEXCODE_SYNTHETIC_SECRET = 'synthetic';
    t.after(() => { if (previous === undefined) delete process.env.NEXCODE_SYNTHETIC_SECRET; else process.env.NEXCODE_SYNTHETIC_SECRET = previous; });
    const [result] = await new ParallelServiceImpl().createRealities(workspace, ['candidate'], 'test/reality.test.js');
    assert.equal(result.exitCode, 0, result.stderr || result.stdout);
});
