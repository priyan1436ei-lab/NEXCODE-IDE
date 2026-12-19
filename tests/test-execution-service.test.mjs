import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
