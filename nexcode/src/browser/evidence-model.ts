import { EvidenceContext } from '../common/test-execution-service';
import { Requirement } from './requirements-manifest';

export interface EvidenceTestResult {
    selector: string;
    outcome: 'passed' | 'failed';
    durationMs: number;
}

export interface EvidenceReport {
    schemaVersion: 1;
    runner: 'node:test';
    command: string[];
    commands?: string[][];
    nodeVersion: string;
    environment?: { platform: string; architecture: string };
    revision?: string;
    configurationSha256?: Record<string, string>;
    startedAt: string;
    finishedAt: string;
    exitCode: number;
    manifestSha256: string;
    fileSha256: Record<string, string>;
    tests: EvidenceTestResult[];
}

export type RequirementStatus = 'verified' | 'failed' | 'testing' | 'unverified';

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSha256(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export function parseEvidenceReport(content: string): EvidenceReport {
    let value: unknown;
    try {
        value = JSON.parse(content);
    } catch (error) {
        throw new Error(`Evidence report must contain valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!isRecord(value) || value.schemaVersion !== 1 || value.runner !== 'node:test') {
        throw new Error('Evidence report must use schemaVersion 1 and the node:test runner.');
    }
    if (!Array.isArray(value.command) || value.command.length === 0
        || !value.command.every(part => typeof part === 'string')) {
        throw new Error('Evidence report command must be a non-empty string array.');
    }
    if (value.commands !== undefined && (!Array.isArray(value.commands)
        || !value.commands.every(command => Array.isArray(command) && command.length > 0
            && command.every(part => typeof part === 'string')))) {
        throw new Error('Evidence report commands must be arrays of non-empty string arrays.');
    }
    if (typeof value.nodeVersion !== 'string'
        || typeof value.startedAt !== 'string'
        || typeof value.finishedAt !== 'string'
        || typeof value.exitCode !== 'number'
        || !Number.isInteger(value.exitCode)
        || !isSha256(value.manifestSha256)
        || !isRecord(value.fileSha256)
        || !Array.isArray(value.tests)) {
        throw new Error('Evidence report is missing required run metadata.');
    }
    const fileSha256: Record<string, string> = Object.create(null);
    for (const [file, hash] of Object.entries(value.fileSha256)) {
        if (!isSha256(hash)) {
            throw new Error(`Evidence report contains an invalid file hash for ${file}.`);
        }
        fileSha256[file] = hash;
    }

    if (!Number.isFinite(Date.parse(value.startedAt)) || !Number.isFinite(Date.parse(value.finishedAt))
        || Date.parse(value.finishedAt) < Date.parse(value.startedAt)) {
        throw new Error('Evidence report timestamps are invalid.');
    }
    if (value.revision !== undefined && (typeof value.revision !== 'string' || !/^[a-f0-9]{40,64}$/.test(value.revision))) {
        throw new Error('Evidence report revision is invalid.');
    }
    if (value.environment !== undefined && (!isRecord(value.environment)
        || typeof value.environment.platform !== 'string' || typeof value.environment.architecture !== 'string')) {
        throw new Error('Evidence report environment is invalid.');
    }
    const configuration = value.configurationSha256;
    if (configuration !== undefined && (!isRecord(configuration)
        || !Object.values(configuration).every(isSha256))) {
        throw new Error('Evidence configuration hashes are invalid.');
    }
    const seen = new Set<string>();
    const tests = value.tests.map((entry, index): EvidenceTestResult => {
        if (!isRecord(entry)
            || typeof entry.selector !== 'string'
            || (entry.outcome !== 'passed' && entry.outcome !== 'failed')
            || typeof entry.durationMs !== 'number'
            || !Number.isFinite(entry.durationMs)
            || entry.durationMs < 0) {
            throw new Error(`Evidence report tests[${index}] is invalid.`);
        }
        if (seen.has(entry.selector)) {
            throw new Error('Evidence report contains duplicate test selectors.');
        }
        seen.add(entry.selector);
        return {
            selector: entry.selector,
            outcome: entry.outcome,
            durationMs: entry.durationMs
        };
    });

    return {
        schemaVersion: 1,
        runner: 'node:test',
        command: value.command,
        ...(value.commands === undefined ? {} : { commands: value.commands }),
        nodeVersion: value.nodeVersion,
        ...(value.revision === undefined ? {} : { revision: value.revision as string }),
        ...(configuration === undefined ? {} : { configurationSha256: configuration as Record<string, string> }),
        ...(value.environment === undefined ? {} : { environment: value.environment as EvidenceReport['environment'] }),
        startedAt: value.startedAt,
        finishedAt: value.finishedAt,
        exitCode: value.exitCode,
        manifestSha256: value.manifestSha256,
        fileSha256,
        tests
    };
}

export function evaluateRequirementStatus(
    requirement: Requirement,
    evidence: EvidenceReport | undefined,
    manifestSha256: string,
    currentFileHashes: Record<string, string>
): RequirementStatus {
    if (!evidence || evidence.manifestSha256 !== manifestSha256 || requirement.tests.length === 0) {
        return 'unverified';
    }

    const referencedFiles = [
        ...requirement.sourceFiles,
        ...requirement.tests.map(selector => selector.slice(0, selector.lastIndexOf('#')))
    ];
    if (referencedFiles.some(file => !evidence.fileSha256[file]
        || evidence.fileSha256[file] !== currentFileHashes[file])) {
        return 'unverified';
    }

    const results = new Map(evidence.tests.map(result => [result.selector, result.outcome]));
    const outcomes = requirement.tests.map(selector => results.get(selector));
    if (outcomes.some(outcome => outcome === 'failed')) {
        return 'failed';
    }
    if (evidence.exitCode === 0 && outcomes.every(outcome => outcome === 'passed')) {
        return 'verified';
    }
    if (outcomes.some(outcome => outcome === 'passed')) {
        return 'testing';
    }
    return 'unverified';
}

// Keep legacy file-only evaluation available for historical reports, while
// current UI must establish the workspace revision and configuration.
export function evidenceContextReason(evidence: EvidenceReport | undefined, context: EvidenceContext | undefined): string | undefined {
    if (!evidence) { return 'No current evidence.'; }
    if (!context || context.revisionState === 'unavailable') { return 'Current Git revision could not be established.'; }
    if (context.revisionState === 'git' && evidence.revision !== context.revision) {
        return 'Evidence belongs to another Git revision or has no recorded revision.';
    }
    if (context.revisionState === 'local' && evidence.revision !== undefined) {
        return 'A Git report cannot verify a non-Git workspace.';
    }
    const recorded = evidence.configurationSha256;
    if (!recorded) { return 'Legacy evidence has no configuration fingerprint. Rerun tests.'; }
    const current = context.configurationSha256;
    if (Object.keys(recorded).length !== Object.keys(current).length
        || Object.keys(current).some(key => recorded[key] !== current[key])) {
        return 'Project configuration or dependency lock changed.';
    }
    return undefined;
}

export function evaluateCurrentRequirement(
    requirement: Requirement, evidence: EvidenceReport | undefined,
    manifestSha256: string, fileSha256: Record<string, string>, context: EvidenceContext | undefined
): { status: RequirementStatus; reason: string } {
    const contextReason = evidenceContextReason(evidence, context);
    if (contextReason || !evidence) { return { status: 'unverified', reason: contextReason ?? 'No current evidence.' }; }
    if (evidence.manifestSha256 !== manifestSha256) { return { status: 'unverified', reason: 'Requirements manifest changed.' }; }
    if (!requirement.tests.length) { return { status: 'unverified', reason: 'No declared tests.' }; }
    const files = [...requirement.sourceFiles, ...requirement.tests.map(selector => selector.slice(0, selector.lastIndexOf('#')))];
    const changed = files.find(file => !evidence.fileSha256[file] || evidence.fileSha256[file] !== fileSha256[file]);
    if (changed) { return { status: 'unverified', reason: 'Linked input changed or is missing: ' + changed }; }
    const status = evaluateRequirementStatus(requirement, evidence, manifestSha256, fileSha256);
    return { status, reason: status === 'verified' ? 'All declared selectors passed with matching recorded inputs.'
        : status === 'failed' ? 'A declared selector failed.'
        : 'Run failed or did not cover every declared selector.' };
}
