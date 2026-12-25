import assert from 'node:assert/strict';
import test from 'node:test';
import evidenceModule from '../nexcode/lib/browser/evidence-model.js';

const { evaluateRequirementStatus, parseEvidenceReport } = evidenceModule;
const requirement = {
    id: 'REQ-001',
    statement: 'A feature works.',
    acceptanceCriteria: ['The expected result is returned.'],
    sourceFiles: ['src/feature.js'],
    tests: ['test/feature.test.js#returns-the-expected-result']
};
const manifestSha256 = 'a'.repeat(64);
const fileSha256 = {
    'src/feature.js': 'b'.repeat(64),
    'test/feature.test.js': 'c'.repeat(64)
};

function createEvidence(overrides = {}) {
    return {
        schemaVersion: 1,
        runner: 'node:test',
        command: ['node:test.run', 'test/feature.test.js'],
        nodeVersion: 'v26.14.0',
        startedAt: '2026-12-11T00:00:00.000Z',
        finishedAt: '2026-12-11T00:00:01.000Z',
        exitCode: 0,
        manifestSha256,
        fileSha256,
        tests: [{
            selector: requirement.tests[0],
            outcome: 'passed',
            durationMs: 1
        }],
        ...overrides
    };
}

test('marks requirements verified only when linked tests and input hashes match', () => {
    const evidence = parseEvidenceReport(JSON.stringify(createEvidence()));

    assert.equal(
        evaluateRequirementStatus(requirement, evidence, manifestSha256, fileSha256),
        'verified'
    );
});

test('keeps stale source evidence unverified', () => {
    const evidence = parseEvidenceReport(JSON.stringify(createEvidence()));

    assert.equal(
        evaluateRequirementStatus(requirement, evidence, manifestSha256, {
            ...fileSha256,
            'src/feature.js': 'd'.repeat(64)
        }),
        'unverified'
    );
});

test('keeps requirements unverified when evidence is absent', () => {
    assert.equal(
        evaluateRequirementStatus(requirement, undefined, manifestSha256, fileSha256),
        'unverified'
    );
});

test('marks a requirement failed when a linked test failed', () => {
    const evidence = parseEvidenceReport(JSON.stringify(createEvidence({
        exitCode: 1,
        tests: [{
            selector: requirement.tests[0],
            outcome: 'failed',
            durationMs: 1
        }]
    })));

    assert.equal(
        evaluateRequirementStatus(requirement, evidence, manifestSha256, fileSha256),
        'failed'
    );
});

test('keeps partial test results in testing state', () => {
    const twoTests = {
        ...requirement,
        tests: [...requirement.tests, 'test/feature.test.js#rejects-invalid-input']
    };
    const evidence = parseEvidenceReport(JSON.stringify(createEvidence()));

    assert.equal(
        evaluateRequirementStatus(twoTests, evidence, manifestSha256, fileSha256),
        'testing'
    );
});

test('rejects malformed evidence hashes', () => {
    assert.throws(
        () => parseEvidenceReport(JSON.stringify(createEvidence({ manifestSha256: 'invalid' }))),
        /required run metadata/
    );
});

test('rejects duplicate test selectors and reversed timestamps', () => {
    const evidence = createEvidence();
    assert.throws(() => parseEvidenceReport(JSON.stringify({ ...evidence, tests: [...evidence.tests, ...evidence.tests] })), /duplicate test selectors/);
    assert.throws(() => parseEvidenceReport(JSON.stringify({ ...evidence, finishedAt: '2020-01-01T00:00:00Z' })), /timestamps/);
});
