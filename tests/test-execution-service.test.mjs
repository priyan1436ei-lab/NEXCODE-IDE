import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseEvidenceReport } from '../nexcode/lib/browser/evidence-model.js';
import { TestExecutionServiceImpl } from '../nexcode/lib/node/test-execution-service.js';

test('runs declared Node selectors and saves hash-linked execution evidence', async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-test-evidence-'));
    t.after(() => rm(parentDir, { recursive: true, force: true }));
    const workspace = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });

    const result = await new TestExecutionServiceImpl().runDeclaredTests(workspace);
    const report = parseEvidenceReport(await readFile(path.join(workspace, '.nexcode', 'evidence.json'), 'utf8'));

    assert.equal(result.exitCode, 0);
    assert.equal(result.passed, 4);
    assert.equal(result.failed, 0);
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.runner, 'node:test');
    assert.equal(report.exitCode, 0);
    assert.equal(report.tests.length, 4);
    assert.equal(report.commands.length, 4);
    assert.equal(report.environment.platform, process.platform);
    assert.ok(report.fileSha256['src/attendance-register.js']);
    assert.ok(report.fileSha256['test/attendance.test.js']);
    assert.ok(report.tests.every(entry => entry.outcome === 'passed' && entry.durationMs > 0));
});

test('records failing declared tests without claiming verification', async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-test-evidence-failure-'));
    t.after(() => rm(parentDir, { recursive: true, force: true }));
    const workspace = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });
    await writeFile(path.join(workspace, 'test/failing.test.js'), [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "test('fails deliberately', () => assert.fail('expected failure'));"
    ].join('\n'));

    const manifestPath = path.join(workspace, '.nexcode', 'requirements.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.requirements.push({
        id: 'REQ-FAILURE-001',
        statement: 'A deliberately failing test is reported.',
        acceptanceCriteria: ['The test failure is captured.'],
        sourceFiles: [],
        tests: ['test/failing.test.js#fails-deliberately']
    });
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

    const result = await new TestExecutionServiceImpl().runDeclaredTests(workspace);
    const report = JSON.parse(await readFile(path.join(workspace, '.nexcode', 'evidence.json'), 'utf8'));

    assert.equal(result.exitCode, 1);
    assert.equal(result.failed, 1);
    assert.equal(report.exitCode, 1);
    assert.equal(report.tests.find(entry => entry.selector === 'test/failing.test.js#fails-deliberately').outcome, 'failed');
});

test('cancels the active test process without writing success-shaped evidence', async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-test-evidence-cancel-'));
    t.after(() => rm(parentDir, { recursive: true, force: true }));
    const workspace = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });

    const manifestPath = path.join(workspace, '.nexcode', 'requirements.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.requirements = [{
        id: 'REQ-CANCEL-001',
        statement: 'Declared test runs can be cancelled.',
        acceptanceCriteria: ['Cancellation stops execution without writing evidence.'],
        sourceFiles: [],
        tests: ['test/long-running.test.js#waits']
    }];
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    await rm(path.join(workspace, '.nexcode/evidence.json'), { force: true });
    await writeFile(path.join(workspace, 'test/long-running.test.js'), [
        "import test from 'node:test';",
        "test('waits', async () => new Promise(resolve => setTimeout(resolve, 30000)));"
    ].join('\n'));

    const service = new TestExecutionServiceImpl();
    const run = service.runDeclaredTests(workspace, 'cancel-test-run');
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await service.cancelRun('cancel-test-run'), true);
    await assert.rejects(run, /Declared test run cancelled/);
    await assert.rejects(readFile(path.join(workspace, '.nexcode/evidence.json')), { code: 'ENOENT' });
    assert.equal(await service.cancelRun('cancel-test-run'), false);
});

test('retiring old evidence blocks stale verification after cancellation and nonzero exit is never a pass', async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-run-regress-'));
    t.after(() => rm(parentDir, { recursive: true, force: true }));
    const workspace = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });
    const manifestPath = path.join(workspace, '.nexcode/requirements.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.requirements = [{
        id: 'REQ-EXIT', statement: 'Run succeeds only with a zero exit.',
        acceptanceCriteria: ['Exit must be zero.'], sourceFiles: [],
        tests: ['test/exit.test.js#selected']
    }];
    await writeFile(manifestPath, JSON.stringify(manifest));
    const file = path.join(workspace, 'test/exit.test.js');
    await writeFile(file, "import test from 'node:test'; test('selected', () => {}); process.exitCode = 1;");
    const service = new TestExecutionServiceImpl();
    const failed = await service.runDeclaredTests(workspace);
    assert.equal(failed.exitCode, 1);
    assert.equal(failed.passed, 0);
    await writeFile(file, "import test from 'node:test'; test('selected', async () => new Promise(r => setTimeout(r, 30000)));");
    const run = service.runDeclaredTests(workspace, 'retire-old');
    await new Promise(resolve => setTimeout(resolve, 200));
    await assert.rejects(service.runDeclaredTests(workspace, 'another'), /already active/);
    assert.equal(await service.cancelRun('retire-old'), true);
    await assert.rejects(run, /cancelled/);
    await assert.rejects(readFile(path.join(workspace, '.nexcode/evidence.json')), { code: 'ENOENT' });
    const archived = await readdir(path.join(workspace, '.nexcode/evidence-history'));
    assert.ok(archived.length >= 1);
});

test('lists bounded archived evidence as history and ignores malformed or symlinked entries', async t => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'nexcode-evidence-history-'));
    t.after(() => rm(parent, { recursive: true, force: true }));
    const workspace = path.join(parent, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });
    const service = new TestExecutionServiceImpl();
    await service.runDeclaredTests(workspace);
    await service.runDeclaredTests(workspace);
    const history = await service.listEvidenceHistory(workspace);
    assert.ok(history.reports.length >= 1);
    assert.ok(history.reports.some(report => report.passed === 4 && report.exitCode === 0));
    assert.equal(history.unreadable, 0);
    const historyPath = path.join(workspace, '.nexcode/evidence-history');
    await writeFile(path.join(historyPath, '9999999999999-00000000-0000-0000-0000-000000000000.json'), 'not JSON');
    const invalid = await service.listEvidenceHistory(workspace);
    assert.equal(invalid.unreadable, 1);
    const { mkdir, symlink } = await import('node:fs/promises');
    const outside = path.join(parent, 'outside');
    await mkdir(outside);
    await symlink(outside, path.join(historyPath, '9999999999998-00000000-0000-0000-0000-000000000000.json'), 'junction');
    assert.equal((await service.listEvidenceHistory(workspace)).unreadable, 2);
});

test('registers run cancellation before asynchronous workspace resolution', async t => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'nexcode-early-cancel-'));
    t.after(() => rm(parent, { recursive: true, force: true }));
    const workspace = path.join(parent, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspace, { recursive: true });
    const service = new TestExecutionServiceImpl();
    const run = service.runDeclaredTests(workspace, 'immediate-cancel');
    assert.equal(await service.cancelRun('immediate-cancel'), true);
    await assert.rejects(run, /Declared test run cancelled/);
    await assert.rejects(readFile(path.join(workspace, '.nexcode/evidence.json')), { code: 'ENOENT' });
});
