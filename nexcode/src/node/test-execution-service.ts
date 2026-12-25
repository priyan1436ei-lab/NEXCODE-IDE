import { injectable } from '@theia/core/shared/inversify';
import { execFile, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { parseRequirementsManifest } from '../browser/requirements-manifest';
import { EvidenceReport, EvidenceTestResult, parseEvidenceReport } from '../browser/evidence-model';
import { TestExecutionService, TestExecutionSummary, EvidenceHistory, EvidenceContext } from '../common/test-execution-service';

import { createTestEnvironment } from './test-environment';

const execFileAsync = promisify(execFile);
const CONFIGURATION_FILES = [
    'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock',
    'tsconfig.json', 'jsconfig.json', 'vitest.config.ts', 'vitest.config.js',
    'jest.config.js', 'jest.config.ts', 'jest.config.cjs', 'jest.config.mjs'
];
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const TEST_TIMEOUT_MS = 5 * 60 * 1000;

interface ProcessFailure extends Error {
    code?: string | number | null;
    stdout?: string | Buffer;
    stderr?: string | Buffer;
    killed?: boolean;
}

interface TestSelector {
    selector: string;
    file: string;
    name: string;
}

interface TestInvocation {
    command: string[];
    output: string;
    exitCode: number;
    durationMs: number;
}

interface ActiveTestRun {
    cancelled: boolean;
    child?: ChildProcess;
}

class CancelledTestRunError extends Error {
    constructor() {
        super('Declared test run cancelled.');
    }
}

function isProcessFailure(error: unknown): error is ProcessFailure {
    return error instanceof Error;
}

function outputText(output: string | Buffer | undefined): string {
    return output?.toString() ?? '';
}

function sha256(content: string): string {
    return createHash('sha256').update(content).digest('hex');
}

function safeWorkspaceSegments(path: string): string[] {
    const segments = path.split('/');
    if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)
        || segments.some(segment => segment === '' || segment === '.' || segment === '..' || /[:<>"|?*\x00-\x1f]/.test(segment) || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
        throw new Error(`Not a safe workspace-relative path: ${path}`);
    }
    return segments;
}

function testNamePattern(name: string): string {
    const words = name.split('-').map(word => word.split('').map(character => {
        const lower = character.toLowerCase();
        const upper = character.toUpperCase();
        return lower === upper ? character : `[${lower}${upper}]`;
    }).join(''));
    return `^${words.join('[-\\s]+')}$`;
}

function selectorName(testName: string): string {
    return testName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function parseTestOutcome(output: string, expectedName: string): 'passed' | 'failed' {
    const outcomes: Array<{ passed: boolean; skipped: boolean }> = [];
    for (const line of output.split(/\r?\n/)) {
        const match = /^\s*(ok|not ok)\s+\d+\s+-\s+(.+?)(?:\s+#\s*(.*))?$/.exec(line);
        if (match && selectorName(match[2]) === expectedName) {
            outcomes.push({
                passed: match[1] === 'ok',
                skipped: /^(?:SKIP|TODO)\b/i.test(match[3] ?? '')
            });
        }
    }
    return outcomes.length > 0 && outcomes.every(outcome => outcome.passed && !outcome.skipped)
        ? 'passed'
        : 'failed';
}

@injectable()
export class TestExecutionServiceImpl implements TestExecutionService {
    private readonly activeRuns = new Map<string, ActiveTestRun>();
    private readonly activeWorkspaces = new Set<string>();

    async runDeclaredTests(workspacePath: string, requestedRunId?: string): Promise<TestExecutionSummary> {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        const runId = requestedRunId ?? randomUUID();
        if (!runId.trim()) {
            throw new Error('Test run ID cannot be empty.');
        }
        if (this.activeRuns.has(runId)) {
            throw new Error(`Test run is already active: ${runId}`);
        }
        // Reserve the run ID before any asynchronous work so an immediate
        // cancellation can find the run even during workspace canonicalization.
        const activeRun: ActiveTestRun = { cancelled: false };
        this.activeRuns.set(runId, activeRun);
        let root: string | undefined;
        let registered = false;
        try {
            root = await realpath(resolve(workspacePath));
            if (this.activeWorkspaces.has(root)) {
                throw new Error('A declared test run is already active for this workspace.');
            }
            this.activeWorkspaces.add(root);
            registered = true;
            return await this.executeDeclaredTests(root, runId, activeRun);
        } finally {
            if (registered && root) {
                this.activeWorkspaces.delete(root);
            }
            if (this.activeRuns.get(runId) === activeRun) {
                this.activeRuns.delete(runId);
            }
        }
    }

    async cancelRun(runId: string): Promise<boolean> {
        const activeRun = this.activeRuns.get(runId);
        if (!activeRun) {
            return false;
        }
        activeRun.cancelled = true;
        if (activeRun.child && !activeRun.child.kill()
            && activeRun.child.exitCode === null && activeRun.child.signalCode === null) {
            throw new Error('Could not terminate the active declared test process.');
        }
        return true;
    }

    async getEvidenceContext(workspacePath: string): Promise<EvidenceContext> {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        const root = await realpath(resolve(workspacePath));
        const configurationSha256: Record<string, string> = {};
        for (const file of CONFIGURATION_FILES) {
            try {
                const info = await lstat(join(root, file));
                if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) {
                    throw new Error('Invalid or oversized configuration input: ' + file);
                }
                configurationSha256[file] = sha256(await this.readWorkspaceFile(root, file));
            } catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
                    throw error;
                }
            }
        }
        try {
            const git = await execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], {
                cwd: root, env: { ...createTestEnvironment(process.env), LC_ALL: 'C' },
                windowsHide: true, timeout: 10_000
            });
            const revision = git.stdout.trim();
            if (/^[a-f0-9]{40,64}$/.test(revision)) {
                return { revisionState: 'git', revision, configurationSha256 };
            }
        } catch (error) {
            // An unborn repository or a missing Git executable is not a local folder.
            if (isProcessFailure(error) && /not a git repository/i.test(outputText(error.stderr))) {
                return { revisionState: 'local', configurationSha256 };
            }
        }
        return { revisionState: 'unavailable', configurationSha256 };
    }

    async listEvidenceHistory(workspacePath: string): Promise<EvidenceHistory> {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        const root = await realpath(resolve(workspacePath));
        const history = join(root, '.nexcode', 'evidence-history');
        const result: EvidenceHistory = { reports: [], unreadable: 0, truncated: false };
        try {
            for (const dir of [join(root, '.nexcode'), history]) {
                const info = await lstat(dir);
                if (!info.isDirectory() || info.isSymbolicLink()) {
                    throw new Error('Evidence history must stay in a real workspace directory.');
                }
            }
        } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
                return result;
            }
            throw error;
        }
        const names = (await readdir(history))
            .filter(name => /^\d{13}-[a-f0-9-]{36}\.json$/i.test(name)).sort().reverse();
        result.truncated = names.length > 20;
        for (const name of names.slice(0, 20)) {
            try {
                const path = join(history, name);
                const info = await lstat(path);
                if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024) {
                    result.unreadable++;
                    continue;
                }
                const report = parseEvidenceReport(await this.readWorkspaceFile(root, '.nexcode/evidence-history/' + name));
                const failed = report.tests.filter(test => test.outcome === 'failed').length;
                result.reports.push({ file: name, finishedAt: report.finishedAt, exitCode: report.exitCode,
                    passed: report.tests.length - failed, failed, revision: report.revision });
            } catch {
                result.unreadable++;
            }
        }
        return result;
    }

    private async executeDeclaredTests(
        workspacePath: string,
        runId: string,
        activeRun: ActiveTestRun
    ): Promise<TestExecutionSummary> {
        const root = await realpath(resolve(workspacePath));
        if (!(await lstat(root)).isDirectory()) {
            throw new Error('Workspace path must be a directory.');
        }

        const manifestContent = await this.readWorkspaceFile(root, '.nexcode/requirements.json');
        const manifest = parseRequirementsManifest(manifestContent);
        // Retire prior current evidence before beginning a fresh attempt. A
        // cancelled, crashed or failed-to-start run cannot leave a Verified badge.
        await this.invalidateEvidence(root);
        if (activeRun.cancelled) {
            throw new CancelledTestRunError();
        }
        const selectors = Array.from(new Set(manifest.requirements.flatMap(requirement => requirement.tests)))
            .map((selector): TestSelector => {
                const separator = selector.lastIndexOf('#');
                return {
                    selector,
                    file: selector.slice(0, separator),
                    name: selector.slice(separator + 1)
                };
            });
        if (selectors.length === 0) {
            throw new Error('No declared Node test selectors were found in the workspace manifest.');
        }

        const inputFiles = new Set([
            ...manifest.requirements.flatMap(requirement => requirement.sourceFiles),
            ...selectors.map(test => test.file)
        ]);
        const fileSha256: Record<string, string> = {};
        for (const file of inputFiles) {
            fileSha256[file] = sha256(await this.readWorkspaceFile(root, file));
        }
        const nodeEnvironment = createTestEnvironment(process.env);
        const context = await this.getEvidenceContext(root);
        if (context.revisionState === 'unavailable') {
            throw new Error('Workspace revision is unavailable; cannot qualify current evidence.');
        }
        const version = await execFileAsync('node', ['--version'], {
            cwd: root, env: nodeEnvironment, windowsHide: true,
            timeout: 10_000, maxBuffer: MAX_OUTPUT_BYTES
        });
        const nodeVersion = version.stdout.trim();
        const startedAt = new Date().toISOString();
        const tests: EvidenceTestResult[] = [];
        const commands: string[][] = [];
        for (const test of selectors) {
            if (activeRun.cancelled) {
                throw new CancelledTestRunError();
            }
            const invocation = await this.runNodeTest(root, test, nodeEnvironment, activeRun);
            commands.push(invocation.command);
            tests.push({
                selector: test.selector,
                outcome: invocation.exitCode === 0 ? parseTestOutcome(invocation.output, test.name) : 'failed',
                durationMs: invocation.durationMs
            });
        }
        const finishedAt = new Date().toISOString();

        if (activeRun.cancelled) {
            throw new CancelledTestRunError();
        }
        for (const file of inputFiles) {
            if (sha256(await this.readWorkspaceFile(root, file)) !== fileSha256[file]) {
                throw new Error(`Workspace input changed during testing; evidence was not saved: ${file}`);
            }
        }
        if (sha256(await this.readWorkspaceFile(root, '.nexcode/requirements.json')) !== sha256(manifestContent)) {
            throw new Error('The requirements manifest changed during testing; evidence was not saved.');
        }

        const finalContext = await this.getEvidenceContext(root);
        if (JSON.stringify(finalContext) !== JSON.stringify(context)) {
            throw new Error('Git revision or configuration changed during testing; evidence was not saved.');
        }
        const failed = tests.filter(test => test.outcome === 'failed').length;
        const report: EvidenceReport = {
            schemaVersion: 1,
            runner: 'node:test',
            command: commands[0],
            commands,
            nodeVersion,
            environment: { platform: process.platform, architecture: process.arch },
            ...(context.revision ? { revision: context.revision } : {}),
            configurationSha256: context.configurationSha256,
            startedAt,
            finishedAt,
            exitCode: failed === 0 ? 0 : 1,
            manifestSha256: sha256(manifestContent),
            fileSha256,
            tests
        };
        if (activeRun.cancelled) {
            throw new CancelledTestRunError();
        }
        await this.writeEvidence(root, JSON.stringify(report, null, 2));
        if (activeRun.cancelled) {
            await rm(join(root, '.nexcode', 'evidence.json'), { force: true });
            throw new CancelledTestRunError();
        }
        if (this.activeRuns.get(runId) === activeRun) {
            this.activeRuns.delete(runId);
        }
        return {
            exitCode: report.exitCode,
            passed: tests.length - failed,
            failed,
            finishedAt
        };
    }

    private async readWorkspaceFile(root: string, relativePath: string): Promise<string> {
        const segments = safeWorkspaceSegments(relativePath);
        let current = root;
        for (let index = 0; index < segments.length; index += 1) {
            current = join(current, segments[index]);
            const info = await lstat(current);
            if (info.isSymbolicLink()) {
                throw new Error(`Refusing to follow a symbolic link while reading ${relativePath}.`);
            }
            if (index < segments.length - 1 && !info.isDirectory()) {
                throw new Error(`Cannot resolve ${relativePath}: ${segments[index]} is not a directory.`);
            }
            if (index === segments.length - 1 && !info.isFile()) {
                throw new Error(`${relativePath} is not a file.`);
            }
        }

        const workspaceRelativePath = relative(root, current);
        if (workspaceRelativePath.startsWith(`..${sep}`) || isAbsolute(workspaceRelativePath)) {
            throw new Error(`Path escapes the workspace: ${relativePath}`);
        }
        return readFile(current, 'utf8');
    }

    private async runNodeTest(
        root: string,
        test: TestSelector,
        env: NodeJS.ProcessEnv,
        activeRun: ActiveTestRun
    ): Promise<TestInvocation> {
        if (activeRun.cancelled) {
            throw new CancelledTestRunError();
        }
        const command = [
            'node',
            '--test',
            '--test-reporter=tap',
            `--test-name-pattern=${testNamePattern(test.name)}`,
            '--',
            test.file
        ];
        const startedAt = Date.now();
        return new Promise((resolveInvocation, rejectInvocation) => {
            const child = execFile('node', command.slice(1), {
                cwd: root,
                env,
                windowsHide: true,
                timeout: TEST_TIMEOUT_MS,
                maxBuffer: MAX_OUTPUT_BYTES,
                encoding: 'utf8'
            }, (error, stdout, stderr) => {
                if (activeRun.child === child) {
                    activeRun.child = undefined;
                }
                if (activeRun.cancelled) {
                    rejectInvocation(new CancelledTestRunError());
                    return;
                }
                if (!error) {
                    resolveInvocation({
                        command,
                        output: `${stdout}\n${stderr}`,
                        exitCode: 0,
                        durationMs: Date.now() - startedAt
                    });
                    return;
                }
                if (!isProcessFailure(error)) {
                    rejectInvocation(error);
                    return;
                }
                if (error.code === 'ENOENT') {
                    rejectInvocation(new Error('Node.js was not found on PATH; declared Node tests cannot run.'));
                    return;
                }
                if (error.killed) {
                    rejectInvocation(new Error(`Declared test timed out after ${TEST_TIMEOUT_MS / 1000} seconds.`));
                    return;
                }
                if (typeof error.code !== 'number') {
                    rejectInvocation(error);
                    return;
                }
                resolveInvocation({
                    command,
                    output: `${outputText(error.stdout)}\n${outputText(error.stderr)}`,
                    exitCode: error.code,
                    durationMs: Date.now() - startedAt
                });
            });
            activeRun.child = child;
        });
    }

    private async invalidateEvidence(root: string): Promise<void> {
        const directory = join(root, '.nexcode');
        const evidencePath = join(directory, 'evidence.json');
        try {
            const info = await lstat(evidencePath);
            if (!info.isFile() || info.isSymbolicLink()) {
                throw new Error('Evidence output must be a regular file.');
            }
            const history = join(directory, 'evidence-history');
            try {
                await mkdir(history);
            } catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
                    throw error;
                }
            }
            const historyStat = await lstat(history);
            if (!historyStat.isDirectory() || historyStat.isSymbolicLink()) {
                throw new Error('Evidence history must be a real workspace directory.');
            }
            await rename(evidencePath, join(history, Date.now() + '-' + randomUUID() + '.json'));
        } catch (error) {
            if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
                throw error;
            }
        }
    }

    private async writeEvidence(root: string, content: string): Promise<void> {
        const directory = join(root, '.nexcode');
        const directoryStat = await lstat(directory);
        if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
            throw new Error('The .nexcode evidence directory must be a real workspace directory.');
        }
        const evidencePath = join(directory, 'evidence.json');
        try {
            if ((await lstat(evidencePath)).isSymbolicLink()) {
                throw new Error('Refusing to replace a symbolic link at .nexcode/evidence.json.');
            }
        } catch (error) {
            if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
                throw error;
            }
        }

        const temporaryPath = join(directory, `.evidence-${randomUUID()}.tmp`);
        try {
            await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' });
            await rename(temporaryPath, evidencePath);
        } finally {
            await rm(temporaryPath, { force: true });
        }
    }
}
