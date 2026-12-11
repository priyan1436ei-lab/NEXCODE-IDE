import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { run } from 'node:test';
import requirementsModule from '../nexcode/lib/browser/requirements-manifest.js';

const { parseRequirementsManifest } = requirementsModule;
const workspaceRoot = realpathSync(process.cwd());
const manifestRelativePath = '.nexcode/requirements.json';
const evidenceRelativePath = '.nexcode/evidence.json';
const startedAt = new Date().toISOString();

function assertSafeRelativePath(candidate) {
    const segments = candidate.split('/');
    if (!candidate || candidate.startsWith('/') || candidate.includes('\\') || /^[A-Za-z]:/.test(candidate)
        || segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
        throw new Error(`Not a safe workspace-relative path: ${candidate}`);
    }
}

function resolveWorkspaceFile(candidate) {
    assertSafeRelativePath(candidate);
    const target = resolve(workspaceRoot, ...candidate.split('/'));
    const workspaceRelative = relative(workspaceRoot, target);
    if (workspaceRelative === '..' || workspaceRelative.startsWith(`..${sep}`) || isAbsolute(workspaceRelative)) {
        throw new Error(`Path leaves the workspace: ${candidate}`);
    }

    const realTarget = realpathSync(target);
    const realRelative = relative(workspaceRoot, realTarget);
    if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) {
        throw new Error(`Path resolves outside the workspace: ${candidate}`);
    }
    return realTarget;
}

function hashFile(relativePath) {
    const filePath = resolveWorkspaceFile(relativePath);
    return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function slugify(name) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function relativePath(filePath) {
    return relative(workspaceRoot, resolve(filePath)).split(sep).join('/');
}

const manifestPath = resolveWorkspaceFile(manifestRelativePath);
const manifestContent = readFileSync(manifestPath, 'utf8');
const manifest = parseRequirementsManifest(manifestContent);
const selectors = [...new Set(manifest.requirements.flatMap(requirement => requirement.tests))];
if (selectors.length === 0) {
    throw new Error('The manifest must link at least one test before evidence can be generated.');
}
const testFiles = [...new Set(selectors.map(selector => selector.slice(0, selector.lastIndexOf('#'))))];
const hashedFiles = [...new Set([
    ...manifest.requirements.flatMap(requirement => requirement.sourceFiles),
    ...testFiles
])];
const hashesBeforeRun = Object.fromEntries(hashedFiles.map(file => [file, hashFile(file)]));
const filePaths = testFiles.map(resolveWorkspaceFile);
const testResults = new Map();
let runSucceeded = false;

for await (const event of run({ files: filePaths, concurrency: 1 })) {
    if (event.type === 'test:summary') {
        runSucceeded = event.data.success;
    } else if (event.type === 'test:pass' || event.type === 'test:fail') {
        const { name, file, details } = event.data;
        if (typeof name !== 'string' || typeof file !== 'string' || name === file) {
            continue;
        }
        const testFile = relativePath(file);
        const selector = `${testFile}#${slugify(name)}`;
        if (selectors.includes(selector)) {
            testResults.set(selector, {
                selector,
                outcome: event.type === 'test:pass' ? 'passed' : 'failed',
                durationMs: typeof details?.duration_ms === 'number' ? details.duration_ms : 0
            });
        }
    }
}

const manifestHashAfterRun = hashFile(manifestRelativePath);
const hashesAfterRun = Object.fromEntries(hashedFiles.map(file => [file, hashFile(file)]));
const filesChangedDuringRun = manifestHashAfterRun !== createHash('sha256').update(manifestContent).digest('hex')
    || hashedFiles.some(file => hashesBeforeRun[file] !== hashesAfterRun[file]);
const complete = selectors.length > 0 && testResults.size === selectors.length;
const exitCode = runSucceeded && complete && !filesChangedDuringRun ? 0 : 1;
const report = {
    schemaVersion: 1,
    runner: 'node:test',
    command: ['node:test.run', ...testFiles],
    nodeVersion: process.version,
    startedAt,
    finishedAt: new Date().toISOString(),
    exitCode,
    manifestSha256: manifestHashAfterRun,
    fileSha256: hashesAfterRun,
    tests: [...testResults.values()].sort((left, right) => left.selector.localeCompare(right.selector))
};

const evidencePath = resolve(workspaceRoot, ...evidenceRelativePath.split('/'));
const evidenceDirectory = dirname(evidencePath);
mkdirSync(evidenceDirectory, { recursive: true });
const realEvidenceDirectory = realpathSync(evidenceDirectory);
const evidenceRelativeDirectory = relative(workspaceRoot, realEvidenceDirectory);
if (evidenceRelativeDirectory === '..' || evidenceRelativeDirectory.startsWith(`..${sep}`) || isAbsolute(evidenceRelativeDirectory)) {
    throw new Error('Evidence directory resolves outside the workspace.');
}
if (existsSync(evidencePath) && lstatSync(evidencePath).isSymbolicLink()) {
    throw new Error('Evidence output must not be a symbolic link.');
}
writeFileSync(evidencePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

for (const result of report.tests) {
    console.log(`${result.outcome.toUpperCase()} ${result.selector}`);
}
console.log(`Evidence written to ${evidenceRelativePath}`);
if (filesChangedDuringRun) {
    console.error('Workspace inputs changed during test execution; evidence is not verified.');
}
if (!complete) {
    console.error('One or more linked tests did not produce an individual result.');
}
process.exitCode = exitCode;
