import { metricsPath, WorkbenchMetrics } from '../common/workbench-metrics';
import { nativeAdapters } from './native-debug';
import { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';
import { pythonDebug } from './python-debug';
import { SecurityAuditTrail } from './security-audit';
import { securityAuditPath } from '../common/security-audit';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common';
import { databaseServicePath } from '../common/database-service';
import { DatabaseServiceImpl } from './database-service';
import { ParallelServiceImpl } from './parallel-service';
import { parallelServicePath } from '../common/parallel-service';
import { CheckpointServiceImpl } from './checkpoint-service';
import { checkpointServicePath } from '../common/checkpoint-service';
import { SecurityServiceImpl } from './security-service';
import { securityServicePath } from '../common/security-service';
import { GitServiceImpl } from './git-service';
import { gitServicePath } from '../common/git-service';
import { TestExecutionServiceImpl } from './test-execution-service';
import { testExecutionServicePath } from '../common/test-execution-service';
import { WorkspaceEditServiceImpl } from './workspace-edit-service';
import { workspaceEditServicePath } from '../common/workspace-edit-service';

import { languageAnalysisPath } from '../common/language-analysis';
import { LanguageAnalysisImpl } from './language-analysis';

import { SearchInWorkspaceServer } from '@theia/search-in-workspace/lib/common/search-in-workspace-interface';
import { NexcodeSearchServer } from './rust-search';

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(DebugAdapterContribution).toConstantValue(pythonDebug);
    for (const adapter of nativeAdapters) bind(DebugAdapterContribution).toConstantValue(adapter);
    rebind(SearchInWorkspaceServer).to(NexcodeSearchServer).inTransientScope();
    bind(ConnectionHandler).toDynamicValue(() => new RpcConnectionHandler<WorkbenchMetrics>(metricsPath, () => ({
        async sample() {
            const start = performance.now();
            await new Promise<void>(resolve => setImmediate(resolve));
            const queueMs = Math.round(performance.now() - start);
            const cpu = process.cpuUsage();
            const memory = process.memoryUsage();
            return {
                rssMiB: Math.round(memory.rss / 1048576), heapMiB: Math.round(memory.heapUsed / 1048576),
                uptimeSeconds: Math.floor(process.uptime()), cpuMicros: cpu.user + cpu.system, atMs: performance.now(), queueMs
            };
        }
    }))).inSingletonScope();
    bind(SecurityAuditTrail).toSelf().inSingletonScope();
    // Expose a read-only facade so a renderer cannot manufacture audit records.
    bind(ConnectionHandler).toDynamicValue(ctx => new RpcConnectionHandler(securityAuditPath, () => ({
        recent: () => ctx.container.get(SecurityAuditTrail).recent()
    }))).inSingletonScope();
    bind(LanguageAnalysisImpl).toSelf().inTransientScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(languageAnalysisPath, proxy => {
            const session = ctx.container.get(LanguageAnalysisImpl);
            proxy.onDidCloseConnection(() => session.dispose());
            return { analyze: session.analyze.bind(session) };
        })
    ).inSingletonScope();
    bind(DatabaseServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(databaseServicePath, () =>
            ctx.container.get(DatabaseServiceImpl)
        )
    ).inSingletonScope();
    bind(ParallelServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(parallelServicePath, () =>
            ctx.container.get(ParallelServiceImpl)
        )
    ).inSingletonScope();
    bind(CheckpointServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(checkpointServicePath, () =>
            ctx.container.get(CheckpointServiceImpl)
        )
    ).inSingletonScope();
    bind(SecurityServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(securityServicePath, () =>
            ctx.container.get(SecurityServiceImpl)
        )
    ).inSingletonScope();
    bind(GitServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(gitServicePath, () =>
            ctx.container.get(GitServiceImpl)
        )
    ).inSingletonScope();
    bind(TestExecutionServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(testExecutionServicePath, () =>
            ctx.container.get(TestExecutionServiceImpl)
        )
    ).inSingletonScope();
    bind(WorkspaceEditServiceImpl).toSelf().inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(workspaceEditServicePath, () =>
            ctx.container.get(WorkspaceEditServiceImpl)
        )
    ).inSingletonScope();
});
