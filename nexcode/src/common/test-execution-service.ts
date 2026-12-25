export const testExecutionServicePath = '/services/nexcode/test-execution';
export const TestExecutionService = Symbol('TestExecutionService');

export interface TestExecutionSummary {
    exitCode: number;
    passed: number;
    failed: number;
    finishedAt: string;
}

export interface HistoricalEvidenceSummary {
    file: string;
    finishedAt: string;
    exitCode: number;
    passed: number;
    failed: number;
    revision?: string;
}

export interface EvidenceHistory {
    reports: HistoricalEvidenceSummary[];
    unreadable: number;
    /** Older history was not inspected. */
    truncated: boolean;
}

export interface EvidenceContext {
    revisionState: 'git' | 'local' | 'unavailable';
    revision?: string;
    configurationSha256: Record<string, string>;
}

export interface TestExecutionService {
    getEvidenceContext(workspacePath: string): Promise<EvidenceContext>;
    runDeclaredTests(workspacePath: string, runId?: string): Promise<TestExecutionSummary>;
    cancelRun(runId: string): Promise<boolean>;
    listEvidenceHistory(workspacePath: string): Promise<EvidenceHistory>;
}
