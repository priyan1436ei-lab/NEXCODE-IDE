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

test('fetches configured remotes and only pulls fast-forward into a clean worktree', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-sync-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bare = path.join(root, 'remote.git');
    const seed = path.join(root, 'seed');
    const workspace = path.join(root, 'workspace');
    await mkdir(seed);
    const git = (cwd, ...args) => execFileAsync('git', args, { cwd });
    await execFileAsync('git', ['init', '-q', '--bare', '--initial-branch=main', bare]);
    await git(seed, 'init', '-q', '-b', 'main');
    await git(seed, 'config', 'user.email', 'nexcode@example.invalid');
    await git(seed, 'config', 'user.name', 'NEXCODE Test');
    await writeFile(path.join(seed, 'remote.txt'), 'initial\n');
    await git(seed, 'add', '.');
    await git(seed, 'commit', '-qm', 'initial');
    await git(seed, 'remote', 'add', 'origin', bare);
    await git(seed, 'push', '-u', 'origin', 'main');
    await git(root, 'clone', '-q', bare, workspace);
    await git(workspace, 'config', 'user.email', 'nexcode@example.invalid');
    await git(workspace, 'config', 'user.name', 'NEXCODE Test');

    const service = new GitServiceImpl();
    const initialHead = (await git(workspace, 'rev-parse', 'HEAD')).stdout.trim();
    assert.deepEqual((await service.inspect(workspace)).tracking, {
        name: 'origin/main',
        ahead: 0,
        behind: 0
    });
    await writeFile(path.join(seed, 'remote.txt'), 'remote update\n');
    await git(seed, 'commit', '-qam', 'remote update');
    await git(seed, 'push');
    await assert.rejects(service.fetch(workspace, false), /explicit confirmation/);
    assert.equal(await service.fetch(workspace, true), 'Fetched configured Git remotes.');
    assert.equal((await git(workspace, 'rev-parse', 'HEAD')).stdout.trim(), initialHead);
    assert.notEqual((await git(workspace, 'rev-parse', 'origin/main')).stdout.trim(), initialHead);
    assert.deepEqual((await service.inspect(workspace)).tracking, {
        name: 'origin/main',
        ahead: 0,
        behind: 1
    });

    await writeFile(path.join(workspace, 'local.txt'), 'keep local work\n');
    await assert.rejects(service.pull(workspace, true), /local changes/);
    await rm(path.join(workspace, 'local.txt'));
    await assert.rejects(service.pull(workspace, false), /explicit confirmation/);
    assert.equal(await service.pull(workspace, true), 'Fast-forward pull completed.');
    const pulledHead = (await git(workspace, 'rev-parse', 'HEAD')).stdout.trim();
    assert.equal(pulledHead, (await git(workspace, 'rev-parse', 'origin/main')).stdout.trim());

    await writeFile(path.join(workspace, 'local-commit.txt'), 'push this commit\n');
    await git(workspace, 'add', '.');
    await git(workspace, 'commit', '-qm', 'local commit');
    assert.deepEqual((await service.inspect(workspace)).tracking, {
        name: 'origin/main',
        ahead: 1,
        behind: 0
    });
    await assert.rejects(service.push(workspace, false), /explicit confirmation/);
    assert.equal(await service.push(workspace, true), 'Push completed using the configured Git push target.');
    assert.equal(
        (await git(bare, '--git-dir', bare, 'rev-parse', 'refs/heads/main')).stdout.trim(),
        (await git(workspace, 'rev-parse', 'HEAD')).stdout.trim()
    );

    await writeFile(path.join(workspace, 'divergent.txt'), 'local commit\n');
    await git(workspace, 'add', '.');
    await git(workspace, 'commit', '-qm', 'local divergence');
    const divergentHead = (await git(workspace, 'rev-parse', 'HEAD')).stdout.trim();
    await git(seed, 'pull', '--ff-only');
    await writeFile(path.join(seed, 'remote.txt'), 'second remote update\n');
    await git(seed, 'commit', '-qam', 'second remote update');
    await git(seed, 'push');
    await service.fetch(workspace, true);
    await assert.rejects(service.pull(workspace, true));
    assert.equal((await git(workspace, 'rev-parse', 'HEAD')).stdout.trim(), divergentHead);
    assert.equal(await readFile(path.join(workspace, 'divergent.txt'), 'utf8'), 'local commit\n');
    assert.deepEqual((await service.inspect(workspace)).tracking, {
        name: 'origin/main',
        ahead: 1,
        behind: 1
    });
});

test('requires configured remotes and an upstream before syncing', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-no-upstream-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q', '-b', 'main'], { cwd: workspace });
    const service = new GitServiceImpl();
    await assert.rejects(service.fetch(workspace, true), /no configured Git remotes/);
    await assert.rejects(service.pull(workspace, true), /no Git upstream/);
    await assert.rejects(service.push(workspace, true), /no Git upstream/);
});

test('publishes the current branch only to a selected configured remote', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-publish-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = path.join(root, 'workspace');
    const remote = path.join(root, 'publish.git');
    await mkdir(workspace);
    const git = (cwd, ...args) => execFileAsync('git', args, { cwd });
    await execFileAsync('git', ['init', '-q', '--bare', '--initial-branch=main', remote]);
    await git(workspace, 'init', '-q', '-b', 'main');
    await git(workspace, 'config', 'user.email', 'nexcode@example.invalid');
    await git(workspace, 'config', 'user.name', 'NEXCODE Test');
    await writeFile(path.join(workspace, 'initial.txt'), 'publishable commit\n');
    await git(workspace, 'add', '.');
    await git(workspace, 'commit', '-qm', 'publishable commit');
    await git(workspace, 'remote', 'add', 'publish-target', remote);

    const service = new GitServiceImpl();
    assert.deepEqual((await service.inspect(workspace)).remotes, ['publish-target']);
    await assert.rejects(service.publishBranch(workspace, 'publish-target', false), /explicit confirmation/);
    await assert.rejects(service.publishBranch(workspace, 'unknown', true), /configured Git remote/);
    assert.match(await service.publishBranch(workspace, 'publish-target', true), /Published main to publish-target/);
    assert.equal(
        (await git(root, '--git-dir', remote, 'rev-parse', 'refs/heads/main')).stdout.trim(),
        (await git(workspace, 'rev-parse', 'HEAD')).stdout.trim()
    );
    assert.deepEqual((await service.inspect(workspace)).tracking, {
        name: 'publish-target/main',
        ahead: 0,
        behind: 0
    });

    await git(workspace, 'switch', '--detach');
    await assert.rejects(service.publishBranch(workspace, 'publish-target', true), /detached HEAD/);
});

test('stashes tracked changes and applies a selected stash only to a clean worktree', async t => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-stash-'));
    t.after(() => rm(workspace, { recursive: true, force: true }));
    await execFileAsync('git', ['init', '-q', '-b', 'main'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspace });
    await execFileAsync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspace });
    await execFileAsync('git', ['config', 'core.autocrlf', 'false'], { cwd: workspace });
    await writeFile(path.join(workspace, 'tracked.txt'), 'base\n');
    await execFileAsync('git', ['add', '.'], { cwd: workspace });
    await execFileAsync('git', ['commit', '-qm', 'base'], { cwd: workspace });
    await writeFile(path.join(workspace, 'tracked.txt'), 'stashed change\n');
    await writeFile(path.join(workspace, 'untracked.txt'), 'stays in worktree\n');

    const service = new GitServiceImpl();
    await assert.rejects(service.stashChanges(workspace, false), /explicit confirmation/);
    assert.match(await service.stashChanges(workspace, true), /Untracked files were left/);
    assert.equal(await readFile(path.join(workspace, 'tracked.txt'), 'utf8'), 'base\n');
    assert.equal(await readFile(path.join(workspace, 'untracked.txt'), 'utf8'), 'stays in worktree\n');
    await assert.rejects(service.stashChanges(workspace, true), /No tracked changes to stash/);

    const stash = (await service.inspect(workspace)).stashes[0];
    assert.ok(stash);
    assert.match(stash.ref, /^stash@\{\d+\}$/);
    assert.match(stash.oid, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i);
    await assert.rejects(service.applyStash(workspace, stash.oid, false), /explicit confirmation/);
    await assert.rejects(service.applyStash(workspace, '0'.repeat(stash.oid.length), true), /no longer available/);
    await assert.rejects(service.applyStash(workspace, stash.oid, true), /clean worktree/);

    await rm(path.join(workspace, 'untracked.txt'));
    assert.match(await service.applyStash(workspace, stash.oid, true), /stash entry was retained/);
    assert.equal(await readFile(path.join(workspace, 'tracked.txt'), 'utf8'), 'stashed change\n');
    assert.equal((await service.inspect(workspace)).stashes[0].oid, stash.oid);

    await execFileAsync('git', ['stash', 'drop', stash.ref], { cwd: workspace });
    await assert.rejects(service.applyStash(workspace, stash.oid, true), /no longer available/);
});

test('creates annotated tags and pushes only the selected tag to a configured remote', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-tag-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = path.join(root, 'workspace');
    const bare = path.join(root, 'remote.git');
    await mkdir(workspace);
    const git = (cwd, ...args) => execFileAsync('git', args, { cwd });
    await execFileAsync('git', ['init', '-q', '--bare', '--initial-branch=main', bare]);
    await git(workspace, 'init', '-q', '-b', 'main');
    await git(workspace, 'config', 'user.email', 'nexcode@example.invalid');
    await git(workspace, 'config', 'user.name', 'NEXCODE Test');
    await git(workspace, 'config', 'core.autocrlf', 'false');
    await writeFile(path.join(workspace, 'release.txt'), 'release contents\n');
    await git(workspace, 'add', '.');
    await git(workspace, 'commit', '-qm', 'release contents');
    await git(workspace, 'remote', 'add', 'release-target', bare);

    const service = new GitServiceImpl();
    assert.deepEqual((await service.inspect(workspace)).tags, []);
    await assert.rejects(service.createTag(workspace, 'v1.0', 'First release', false), /explicit confirmation/);
    await assert.rejects(service.createTag(workspace, 'bad tag', 'Invalid ref', true), /not a valid Git ref/);
    await assert.rejects(service.createTag(workspace, 'v1.0', '  ', true), /message must contain/);
    assert.match(await service.createTag(workspace, 'v1.0', 'First release', true), /Created annotated tag v1.0/);
    assert.equal((await git(workspace, 'cat-file', '-t', 'refs/tags/v1.0')).stdout.trim(), 'tag');
    assert.ok((await service.inspect(workspace)).tags.includes('v1.0'));
    await assert.rejects(service.createTag(workspace, 'v1.0', 'Replacement', true), /will not be overwritten/);
    await assert.rejects(service.pushTag(workspace, 'v1.0', 'unknown', true), /configured Git remote/);
    await assert.rejects(service.pushTag(workspace, 'v1.0', 'release-target', false), /explicit confirmation/);
    assert.match(await service.pushTag(workspace, 'v1.0', 'release-target', true), /Pushed tag v1.0/);
    assert.match((await git(root, '--git-dir', bare, 'show-ref', '--verify', 'refs/tags/v1.0')).stdout, /refs\/tags\/v1\.0/);
});

test('redacts credentials from Git synchronization errors', async () => {
    const service = new GitServiceImpl();
    service.git = async () => {
        throw new Error("Authentication failed for 'https://alice:secret@example.invalid/repo.git?access_token=query-secret'");
    };
    await assert.rejects(service.networkGit('unused', ['fetch']), error => {
        assert.match(error.message, /https:\/\/\[redacted\]@example\.invalid\/repo\.git\?access_token=\[redacted\]/);
        assert.doesNotMatch(error.message, /alice|secret|query-secret/);
        return true;
    });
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
    assert.deepEqual(empty.reflog, []);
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
    assert.ok(staged.reflog.some(entry => entry.includes('first')));
    await git('switch','--detach');
    const detached = await service.inspect(dir);
    assert.equal(detached.branch,'(detached HEAD)');
    assert.equal(detached.log.length,1);
    assert.ok(detached.reflog.length > 0);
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
