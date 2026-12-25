import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import requirementsModule from '../nexcode/lib/browser/requirements-manifest.js';

const { parseRequirementsManifest } = requirementsModule;
const fixture = readFileSync(new URL('./fixtures/attendance/.nexcode/requirements.json', import.meta.url), 'utf8');

test('parses the deterministic attendance requirements', () => {
    const manifest = parseRequirementsManifest(fixture);

    assert.equal(manifest.project, 'Attendance fixture');
    assert.deepEqual(
        manifest.requirements.map(requirement => requirement.id),
        ['REQ-STUDENT-001', 'REQ-ATTENDANCE-001']
    );
});

test('rejects unsupported manifest versions', () => {
    assert.throws(
        () => parseRequirementsManifest(JSON.stringify({ schemaVersion: 2, project: 'x', requirements: [] })),
        /schemaVersion 1/
    );
});

test('rejects duplicate requirement IDs', () => {
    const duplicate = {
        schemaVersion: 1,
        project: 'Example',
        requirements: [
            { id: 'REQ-001', statement: 'One', acceptanceCriteria: ['A'], sourceFiles: [], tests: [] },
            { id: 'REQ-001', statement: 'Two', acceptanceCriteria: ['B'], sourceFiles: [], tests: [] }
        ]
    };

    assert.throws(() => parseRequirementsManifest(JSON.stringify(duplicate)), /duplicated/);
});

test('rejects requirements without acceptance criteria', () => {
    const invalid = {
        schemaVersion: 1,
        project: 'Example',
        requirements: [
            { id: 'REQ-001', statement: 'One', acceptanceCriteria: [], sourceFiles: [], tests: [] }
        ]
    };

    assert.throws(() => parseRequirementsManifest(JSON.stringify(invalid)), /acceptanceCriteria/);
});

test('rejects paths that escape the workspace', () => {
    const invalid = {
        schemaVersion: 1,
        project: 'Example',
        requirements: [
            {
                id: 'REQ-001',
                statement: 'One',
                acceptanceCriteria: ['A'],
                sourceFiles: ['../outside.txt'],
                tests: []
            }
        ]
    };

    assert.throws(() => parseRequirementsManifest(JSON.stringify(invalid)), /safe workspace-relative path/);
});

test('accepts legacy manifests without source file references', () => {
    const legacy = {
        schemaVersion: 1,
        project: 'Example',
        requirements: [{
            id: 'REQ-001',
            statement: 'One',
            acceptanceCriteria: ['A'],
            tests: []
        }]
    };

    assert.deepEqual(parseRequirementsManifest(JSON.stringify(legacy)).requirements[0].sourceFiles, []);
});

test('rejects Windows alternate streams and device names in declared file paths', () => {
    const base = { schemaVersion: 1, project: 'Safe paths', requirements: [
        { id: 'R1', statement: 'safe', acceptanceCriteria: ['safe'], sourceFiles: ['src/a.js'], tests: [] }
    ] };
    for (const file of ['src/a.js:secret', 'src/CON.txt', 'src/file.', 'src/a?b.js']) {
        base.requirements[0].sourceFiles = [file];
        assert.throws(() => parseRequirementsManifest(JSON.stringify(base)), /safe workspace-relative path/);
    }
});
