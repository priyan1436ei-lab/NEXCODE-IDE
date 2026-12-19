export const testExecutionServicePath = '/services/nexcode/test-execution';
export const TestExecutionService = Symbol('TestExecutionService');

export interface TestExecutionSummary {
    exitCode: number;
    passed: number;
    failed: number;
    finishedAt: string;
}

export interface TestExecutionService {
    runDeclaredTests(workspacePath: string, runId?: string): Promise<TestExecutionSummary>;
    cancelRun(runId: string): Promise<boolean>;
}
