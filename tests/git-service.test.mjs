import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { GitServiceImpl } from '../nexcode/lib/node/git-service.js';

const execFileAsync = promisify(execFile);

test('inspects status/diff/log and creates a local commit', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await writeFile(path.join(workspace, 'sample.txt'), 'initial');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'initial'], { cwd: workspace });
    await writeFile(path.join(workspace, 'sample.txt'), 'changed');

    const service = new GitServiceImpl();
    const before = await service.inspect(workspace);
    assert.ok(before.branch);
    assert.notEqual(before.branch, '(detached HEAD)');
    assert.ok(before.status.some(entry => entry.path === 'sample.txt'));
    await assert.rejects(service.commit(workspace, 'test commit', true));
    assert.equal((await service.inspect(workspace)).status.length, 1);
    await service.stageFile(workspace, 'sample.txt', true);

    const commitOutput = await service.commit(workspace, 'test commit', true);
    assert.match(commitOutput, /test commit|1 file changed|create mode/i);
    const after = await service.inspect(workspace);
    assert.equal(after.status.length, 0);
    assert.equal(after.log.length >= 1, true);
});

test('commits only staged files and leaves unstaged changes untouched', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-commit-staged-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await writeFile(path.join(workspace, 'staged.txt'), 'initial\n');
    await writeFile(path.join(workspace, 'unstaged.txt'), 'initial\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'initial'], { cwd: workspace });
    await writeFile(path.join(workspace, 'staged.txt'), 'staged change\n');
    await writeFile(path.join(workspace, 'unstaged.txt'), 'unstaged change\n');

    const service = new GitServiceImpl();
    await service.stageFile(workspace, 'staged.txt', true);
    await service.commit(workspace, 'commit staged file', true);

    const result = await service.inspect(workspace);
    assert.deepEqual(result.status, [{ status: ' M', path: 'unstaged.txt' }]);
    assert.equal(await readFile(path.join(workspace, 'staged.txt'), 'utf8'), 'staged change\n');
    assert.equal(await readFile(path.join(workspace, 'unstaged.txt'), 'utf8'), 'unstaged change\n');
});

test('reviews unstaged and staged patches while staging only confirmed workspace paths', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-stage-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await writeFile(path.join(workspace, 'sample.txt'), 'initial\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'initial'], { cwd: workspace });
    await writeFile(path.join(workspace, 'sample.txt'), 'changed\n');

    const service = new GitServiceImpl();
    assert.match(await service.diffFile(workspace, 'sample.txt', false), /-initial[\s\S]*\+changed/);
    await assert.rejects(service.stageFile(workspace, '../sample.txt', true), /workspace-relative path/);
    await assert.rejects(service.stageFile(workspace, 'sample.txt', false), /explicit confirmation/);

    assert.equal(await service.stageFile(workspace, 'sample.txt', true), 'sample.txt');
    const staged = await service.inspect(workspace);
    assert.ok(staged.status.some(entry => entry.status === 'M ' && entry.path === 'sample.txt'));
    assert.match(await service.diffFile(workspace, 'sample.txt', true), /-initial[\s\S]*\+changed/);
    assert.equal(await service.diffFile(workspace, 'sample.txt', false), '');
    await assert.rejects(service.unstageFile(workspace, 'sample.txt', false), /explicit confirmation/);
    assert.equal(await service.unstageFile(workspace, 'sample.txt', true), 'sample.txt');
    const unstaged = await service.inspect(workspace);
    assert.ok(
        unstaged.status.some(entry => entry.status === ' M' && entry.path === 'sample.txt'),
        JSON.stringify(unstaged.status)
    );
    assert.equal(await service.diffFile(workspace, 'sample.txt', true), '');
    assert.match(await service.diffFile(workspace, 'sample.txt', false), /-initial[\s\S]*\+changed/);
});

test('unstages a newly added file before the repository has its first commit', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-unborn-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await writeFile(path.join(workspace, 'new-file.txt'), 'keep this file\n');
    await execFileAsync('git', ['add', '--', 'new-file.txt'], { cwd: workspace });

    const service = new GitServiceImpl();
    assert.equal(await service.unstageFile(workspace, 'new-file.txt', true), 'new-file.txt');
    assert.ok((await service.inspect(workspace)).status.some(entry =>
        entry.status === '??' && entry.path === 'new-file.txt'
    ));
    assert.equal(await readFile(path.join(workspace, 'new-file.txt'), 'utf8'), 'keep this file\n');
});

test('reports and resolves merge conflicts separately from ordinary changes', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-conflict-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await writeFile(path.join(workspace, 'conflict.txt'), 'base\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'base'], { cwd: workspace });
    await execFileAsync('git', ['branch', '-M', 'main'], { cwd: workspace });
    await execFileAsync('git', ['checkout', '-qb', 'feature'], { cwd: workspace });
    await writeFile(path.join(workspace, 'conflict.txt'), 'feature\n');
    await execFileAsync('git', ['commit', '-qam', 'feature change'], { cwd: workspace });
    await execFileAsync('git', ['checkout', '-q', 'main'], { cwd: workspace });
    await writeFile(path.join(workspace, 'conflict.txt'), 'main\n');
    await execFileAsync('git', ['commit', '-qam', 'main change'], { cwd: workspace });
    await assert.rejects(
        execFileAsync('git', ['merge', 'feature'], { cwd: workspace }),
        error => error.code === 1 && /CONFLICT/.test(`${error.stdout}${error.stderr}`)
    );

    const service = new GitServiceImpl();
    const result = await service.inspect(workspace);
    assert.ok(result.status.some(entry => entry.status === 'UU' && entry.path === 'conflict.txt'));
    assert.deepEqual(result.conflicts, [{ status: 'UU', path: 'conflict.txt' }]);
    await assert.rejects(service.resolveMergeConflict(workspace, 'conflict.txt', 'ours', false), /explicit confirmation/);
    await assert.rejects(service.resolveMergeConflict(workspace, 'ordinary.txt', 'ours', true), /currently reported as conflicted/);
    assert.equal(await service.resolveMergeConflict(workspace, 'conflict.txt', 'theirs', true), 'conflict.txt');
    assert.equal((await readFile(path.join(workspace, 'conflict.txt'), 'utf8')).replace(/\r\n/g, '\n'), 'feature\n');
    const resolved = await service.inspect(workspace);
    assert.deepEqual(resolved.conflicts, []);
    assert.ok(resolved.status.some(entry => entry.status === 'M ' && entry.path === 'conflict.txt'));
});

test('lists local branches and switches only with explicit confirmation', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-branch-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await writeFile(path.join(workspace, 'sample.txt'), 'initial\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'initial'], { cwd: workspace });
    await execFileAsync('git', ['switch', '-qc', 'feature'], { cwd: workspace });

    const service = new GitServiceImpl();
    const result = await service.inspect(workspace);
    assert.deepEqual(result.branches.sort(), ['feature', 'master'].sort());
    await assert.rejects(service.switchBranch(workspace, 'master', false), /explicit confirmation/);
    await assert.rejects(service.switchBranch(workspace, 'bad..name', true), /valid Git branch/);
    await assert.rejects(service.createBranch(workspace, 'topic', false), /explicit confirmation/);
    await assert.rejects(service.createBranch(workspace, 'bad..name', true), /valid Git branch/);
    assert.equal(await service.createBranch(workspace, 'topic', true), 'topic');
    assert.equal((await service.inspect(workspace)).branch, 'topic');
    await assert.rejects(service.createBranch(workspace, 'topic', true));
    assert.equal(await service.switchBranch(workspace, 'master', true), 'master');
    assert.equal((await service.inspect(workspace)).branch, 'master');
    await assert.rejects(service.deleteBranch(workspace, 'master', true), /current branch/);
    await assert.rejects(service.deleteBranch(workspace, 'feature', false), /explicit confirmation/);
    assert.equal(await service.deleteBranch(workspace, 'feature', true), 'feature');
    assert.ok(!(await service.inspect(workspace)).branches.includes('feature'));
    await assert.rejects(service.deleteBranch(workspace, 'missing', true));

    await service.createBranch(workspace, 'unmerged', true);
    await writeFile(path.join(workspace, 'sample.txt'), 'unmerged change\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'unmerged change'], { cwd: workspace });
    await service.switchBranch(workspace, 'master', true);
    await writeFile(path.join(workspace, 'sample.txt'), 'main change\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'main change'], { cwd: workspace });
    await assert.rejects(service.deleteBranch(workspace, 'unmerged', true));
    assert.ok((await service.inspect(workspace)).branches.includes('unmerged'));
});

test('reviews nested untracked files with spaces without changing the index', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode git review '));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q'], { cwd: workspace });
    await mkdir(path.join(workspace, 'new folder'));
    const name = 'new folder/file [1].ts';
    await writeFile(path.join(workspace, name), 'export const value = 42;\n');
    await writeFile(path.join(workspace, 'new folder/file 1.ts'), 'different file\n');
    const service = new GitServiceImpl();
    const before = await service.inspect(workspace);
    assert.ok(before.status.some(entry => entry.path === name && entry.status === '??'));
    const patch = await service.diffFile(workspace, name, false);
    assert.match(patch, /new file mode/);
    assert.match(patch, /\+export const value = 42;/);
    assert.doesNotMatch(patch, /different file/);
    assert.equal(await service.diffFile(workspace, name, true), '');
    assert.deepEqual((await service.inspect(workspace)).status, before.status);
});

test('fast status preserves unborn and detached HEAD, branch names and staged-only state', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-status-'));
    t.after(() => rm(dir, {recursive:true,force:true}));
    const git = (...args) => execFileAsync('git', args, {cwd:dir});
    const service = new GitServiceImpl();
    await git('init','-q','-b','main');
    const empty = await service.inspect(dir);
    assert.equal(empty.branch, 'main');
    assert.deepEqual(empty.log, []);
    await writeFile(path.join(dir,'note.txt'), 'v1');
    await git('add','.');
    await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','first');
    await git('branch','a-first');
    await writeFile(path.join(dir,'note.txt'), 'v2');
    await git('add','.');
    const staged = await service.inspect(dir);
    assert.equal(staged.branch,'main');
    assert.deepEqual(staged.branches,['a-first','main']);
    assert.equal(staged.diff,'');
    assert.equal(staged.status[0].status,'M ');
    await git('switch','--detach');
    const detached = await service.inspect(dir);
    assert.equal(detached.branch,'(detached HEAD)');
    assert.equal(detached.log.length,1);
});

test('coalesces Git bursts, keeps separate roots independent and refreshes after a stage', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-burst-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const other = await mkdtemp(path.join(os.tmpdir(), 'nx-other-'));
    t.after(() => rm(other, {recursive: true, force: true}));
    for (const root of [dir, other]) await execFileAsync('git', ['init', '-q', '-b', 'main'], {cwd: root});
    await writeFile(path.join(dir, 'note.txt'), 'new');
    const service = new GitServiceImpl();
    const snapshot = service.readSnapshot.bind(service);
    const started = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let reads = 0;
    service.readSnapshot = async root => {
        if (root !== dir || ++reads > 1) return snapshot(root);
        const result = await snapshot(root);
        started.resolve();
        await resume.promise;
        return result;
    };
    const burst = () => Promise.all(Array.from({length: 50}, () => service.inspect(dir)));
    const first = burst();
    await started.promise;
    assert.deepEqual((await service.inspect(other)).status, []);
    await service.stageFile(dir, 'note.txt', true);
    const second = burst();
    assert.equal(reads, 1);
    resume.resolve();
    for (const result of await first) assert.deepEqual(result.status, [{status: '??', path: 'note.txt'}]);
    for (const result of await second) assert.deepEqual(result.status, [{status: 'A ', path: 'note.txt'}]);
    assert.equal(reads, 2);
    assert.equal(service.active.size, 0);
    assert.equal(service.pending.size, 0);
});

test('Git inspection recovers from a failed burst without retaining the workspace', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nx-retry-'));
    t.after(() => rm(root, {recursive: true, force: true}));
    const service = new GitServiceImpl();
    const rejected = await Promise.allSettled([service.inspect(root), service.inspect(root)]);
    assert.ok(rejected.every(result => result.status === 'rejected'));
    assert.equal(service.active.size, 0);
    assert.equal(service.pending.size, 0);
    await execFileAsync('git', ['init', '-q', '-b', 'main'], {cwd: root});
    assert.equal((await service.inspect(root)).branch, 'main');
});

test('Git separates staged and working summaries before and after the initial commit', async t => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'nx-split-'));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const git = (...args) => execFileAsync('git', args, {cwd});
    await git('init','-q');
    const service = new GitServiceImpl();
    await writeFile(path.join(cwd,'first.txt'), 'one\n');
    await git('add','first.txt');
    const initial = await service.inspect(cwd);
    assert.match(initial.stagedDiff, /first\.txt/);
    assert.equal(initial.diff, '');
    await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','first');
    await writeFile(path.join(cwd,'first.txt'), 'two\n');
    await writeFile(path.join(cwd,'second.txt'), 'three\n');
    await git('add','second.txt');
    const mixed = await service.inspect(cwd);
    assert.match(mixed.stagedDiff, /second\.txt/);
    assert.doesNotMatch(mixed.stagedDiff, /first\.txt/);
    assert.match(mixed.diff, /first\.txt/);
    assert.doesNotMatch(mixed.diff, /second\.txt/);
});
