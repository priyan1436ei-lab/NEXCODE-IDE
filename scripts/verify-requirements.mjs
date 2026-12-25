import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestExecutionServiceImpl } from '../nexcode/lib/node/test-execution-service.js';
import { parseEvidenceReport } from '../nexcode/lib/browser/evidence-model.js';

const workspace = process.cwd();
const service = new TestExecutionServiceImpl();
const runId = 'cli-verification';
const cancel = () => { void service.cancelRun(runId).catch(error => console.error(error.message)); };
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);
try {
    const summary = await service.runDeclaredTests(workspace, runId);
    const report = parseEvidenceReport(await readFile(join(workspace, '.nexcode', 'evidence.json'), 'utf8'));
    for (const result of report.tests) {
        console.log(`${result.outcome.toUpperCase()} ${result.selector}`);
    }
    console.log('Evidence written to .nexcode/evidence.json');
    process.exitCode = summary.exitCode;
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
} finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
}
