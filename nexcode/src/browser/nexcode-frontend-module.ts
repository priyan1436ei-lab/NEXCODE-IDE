import { LabelProviderContribution } from '@theia/core/lib/browser/label-provider';
import { LanguageIcons } from './language-icons';
import { ConfirmDialog } from '@theia/core/lib/browser/dialogs';
import { WebSocketConnectionProvider } from '@theia/core/lib/browser/messaging';
import { PluginServer, pluginServerJsonRpcPath } from '@theia/plugin-ext/lib/common/plugin-protocol';
import { approveExtension } from './extension-install';
import { EditorCheck } from './editor-check';
import { CommandContribution } from '@theia/core/lib/common';
import { securityAuditPath, SecurityAuditReader } from '../common/security-audit';
import { NexcodeThemeContribution } from './nexcode-theme-contribution';
import '../../src/browser/nexcode-workbench.css';
import { ContainerModule } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, bindViewContribution } from '@theia/core/lib/browser';
import { WidgetFactory } from '@theia/core/lib/browser/widget-manager';
import { RequirementsViewContribution } from './requirements-view-contribution';
import { RequirementsWidget } from './requirements-widget';
import { ArchitectureViewContribution } from './architecture-view-contribution';
import { ArchitectureWidget } from './architecture-widget';
import { ApiViewContribution } from './api-view-contribution';
import { ApiWidget } from './api-widget';
import { ModelViewContribution } from './model-view-contribution';
import { ModelWidget } from './model-widget';
import { AgentViewContribution } from './agent-view-contribution';
import { AgentWidget } from './agent-widget';
import { PermissionService } from './permission-service';
import { PermissionsViewContribution } from './permissions-view-contribution';
import { PermissionsWidget } from './permissions-widget';
import { SecurityViewContribution } from './security-view-contribution';
import { SecurityWidget } from './security-widget';
import { DesignViewContribution } from './design-view-contribution';
import { DesignWidget } from './design-widget';
import { DatabaseViewContribution } from './database-view-contribution';
import { DatabaseWidget } from './database-widget';
import { ParallelViewContribution } from './parallel-view-contribution';
import { ParallelWidget } from './parallel-widget';
import { LanguageViewContribution } from './language-view-contribution';
import { LanguageWidget } from './language-widget';
import { DeploymentViewContribution } from './deployment-view-contribution';
import { DeploymentWidget } from './deployment-widget';
import { GitViewContribution } from './git-view-contribution';
import { GitWidget } from './git-widget';
import { SettingsViewContribution } from './settings-view-contribution';
import { SettingsWidget } from './settings-widget';
import { GitService, gitServicePath } from '../common/git-service';
import { ParallelService, parallelServicePath } from '../common/parallel-service';
import { CheckpointService, checkpointServicePath } from '../common/checkpoint-service';
import { RemoteConnectionProvider, ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { DatabaseService, databaseServicePath } from '../common/database-service';
import { TestExecutionService, testExecutionServicePath } from '../common/test-execution-service';
import { WorkspaceEditService, workspaceEditServicePath } from '../common/workspace-edit-service';
import { SecurityService, securityServicePath } from '../common/security-service';
import { WelcomeViewContribution } from './welcome-view-contribution';
import { WelcomeWidget } from './welcome-widget';
import '../../src/browser/requirements-widget.css';
import '../../src/browser/welcome-widget.css';
import '../../src/browser/architecture-widget.css';
import '../../src/browser/api-widget.css';
import '../../src/browser/model-widget.css';
import '../../src/browser/agent-widget.css';
import '../../src/browser/permissions-widget.css';
import '../../src/browser/security-widget.css';
import '../../src/browser/design-widget.css';
import '../../src/browser/database-widget.css';
import '../../src/browser/parallel-widget.css';
import '../../src/browser/language-widget.css';
import '../../src/browser/deployment-widget.css';
import '../../src/browser/git-widget.css';
import '../../src/browser/settings-widget.css';

import { LanguageAnalysis, languageAnalysisPath } from '../common/language-analysis';

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    bind(LanguageIcons).toSelf().inSingletonScope();
    bind(LabelProviderContribution).toService(LanguageIcons);
    // Guard the workbench install path, including VSIX. This is a UI consent check.
    rebind(PluginServer).toDynamicValue(ctx => {
        const permissions = ctx.container.get(PermissionService);
        const server = ctx.container.get(WebSocketConnectionProvider).createProxy<PluginServer>(pluginServerJsonRpcPath);
        const install: PluginServer['install'] = async (entry, type, options) => {
            await approveExtension(entry, key => permissions.get(key), msg =>
                new ConfirmDialog({ title: 'Install extension', msg, ok: 'Install', cancel: 'Cancel' }).open());
            return server.install(entry, type, options);
        };
        return new Proxy(server, {
            get: (target, property) => property === 'install' ? install : Reflect.get(target, property)
        });
    }).inSingletonScope();
    bind(CommandContribution).to(EditorCheck).inSingletonScope();
    bind(SecurityAuditReader).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<SecurityAuditReader>(securityAuditPath)).inSingletonScope();
    bind(NexcodeThemeContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(NexcodeThemeContribution);
    bind(LanguageAnalysis).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<LanguageAnalysis>(languageAnalysisPath)
    ).inSingletonScope();
    bind(SettingsWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: SettingsWidget.ID,
        createWidget: () => container.get(SettingsWidget)
    })).inSingletonScope();
    bindViewContribution(bind, SettingsViewContribution);
    bind(FrontendApplicationContribution).toService(SettingsViewContribution);
    bind(GitService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<GitService>(gitServicePath)
    ).inSingletonScope();
    bind(GitWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: GitWidget.ID,
        createWidget: () => container.get(GitWidget)
    })).inSingletonScope();
    bindViewContribution(bind, GitViewContribution);
    bind(FrontendApplicationContribution).toService(GitViewContribution);
    bind(DeploymentWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: DeploymentWidget.ID,
        createWidget: () => container.get(DeploymentWidget)
    })).inSingletonScope();
    bindViewContribution(bind, DeploymentViewContribution);
    bind(FrontendApplicationContribution).toService(DeploymentViewContribution);
    bind(CheckpointService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<CheckpointService>(checkpointServicePath)
    ).inSingletonScope();
    bind(LanguageWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: LanguageWidget.ID,
        createWidget: () => container.get(LanguageWidget)
    })).inSingletonScope();
    bindViewContribution(bind, LanguageViewContribution);
    bind(FrontendApplicationContribution).toService(LanguageViewContribution);
    bind(ParallelService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<ParallelService>(parallelServicePath)
    ).inSingletonScope();
    bind(ParallelWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: ParallelWidget.ID,
        createWidget: () => container.get(ParallelWidget)
    })).inSingletonScope();
    bindViewContribution(bind, ParallelViewContribution);
    bind(FrontendApplicationContribution).toService(ParallelViewContribution);
    bind(DatabaseService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<DatabaseService>(databaseServicePath)
    ).inSingletonScope();
    bind(TestExecutionService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<TestExecutionService>(testExecutionServicePath)
    ).inSingletonScope();
    bind(WorkspaceEditService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<WorkspaceEditService>(workspaceEditServicePath)
    ).inSingletonScope();
    bind(DatabaseWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: DatabaseWidget.ID,
        createWidget: () => container.get(DatabaseWidget)
    })).inSingletonScope();
    bindViewContribution(bind, DatabaseViewContribution);
    bind(FrontendApplicationContribution).toService(DatabaseViewContribution);
    bind(DesignWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: DesignWidget.ID,
        createWidget: () => container.get(DesignWidget)
    })).inSingletonScope();
    bindViewContribution(bind, DesignViewContribution);
    bind(FrontendApplicationContribution).toService(DesignViewContribution);
    bind(PermissionService).toSelf().inSingletonScope();
    bind(PermissionsWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: PermissionsWidget.ID,
        createWidget: () => container.get(PermissionsWidget)
    })).inSingletonScope();
    bindViewContribution(bind, PermissionsViewContribution);
    bind(FrontendApplicationContribution).toService(PermissionsViewContribution);
    bind(SecurityService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider)
            .createProxy<SecurityService>(securityServicePath)
    ).inSingletonScope();
    bind(SecurityWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: SecurityWidget.ID,
        createWidget: () => container.get(SecurityWidget)
    })).inSingletonScope();
    bindViewContribution(bind, SecurityViewContribution);
    bind(FrontendApplicationContribution).toService(SecurityViewContribution);
    bind(AgentWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: AgentWidget.ID,
        createWidget: () => container.get(AgentWidget)
    })).inSingletonScope();
    bindViewContribution(bind, AgentViewContribution);
    bind(FrontendApplicationContribution).toService(AgentViewContribution);
    bind(ModelWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: ModelWidget.ID,
        createWidget: () => container.get(ModelWidget)
    })).inSingletonScope();
    bindViewContribution(bind, ModelViewContribution);
    bind(FrontendApplicationContribution).toService(ModelViewContribution);
    bind(ApiWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: ApiWidget.ID,
        createWidget: () => container.get(ApiWidget)
    })).inSingletonScope();
    bindViewContribution(bind, ApiViewContribution);
    bind(FrontendApplicationContribution).toService(ApiViewContribution);
    bind(ArchitectureWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: ArchitectureWidget.ID,
        createWidget: () => container.get(ArchitectureWidget)
    })).inSingletonScope();
    bindViewContribution(bind, ArchitectureViewContribution);
    bind(FrontendApplicationContribution).toService(ArchitectureViewContribution);
    bind(RequirementsWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: RequirementsWidget.ID,
        createWidget: () => container.get(RequirementsWidget)
    })).inSingletonScope();
    bindViewContribution(bind, RequirementsViewContribution);
    bind(FrontendApplicationContribution).toService(RequirementsViewContribution);
    bind(WelcomeWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: WelcomeWidget.ID,
        createWidget: () => container.get(WelcomeWidget)
    })).inSingletonScope();
    bindViewContribution(bind, WelcomeViewContribution);
    bind(FrontendApplicationContribution).toService(WelcomeViewContribution);
});
