import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { WelcomeWidget } from './welcome-widget';

@injectable()
export class WelcomeViewContribution extends AbstractViewContribution<WelcomeWidget> implements FrontendApplicationContribution {
    constructor(@inject(WorkspaceService) private readonly workspaceService: WorkspaceService) {
        super({
            widgetId: WelcomeWidget.ID,
            widgetName: 'Welcome',
            defaultWidgetOptions: { area: 'main', rank: 0 },
            toggleCommandId: 'nexcode:welcome:open'
        });
    }

    async onDidInitializeLayout(app: FrontendApplication): Promise<void> {
        await this.workspaceService.ready;
        if ((await this.workspaceService.roots).length) {
            await this.closeView();
        } else if (!app.shell.getWidgets('main').length) {
            await this.openView({ area: 'main', activate: true });
        }
        this.workspaceService.onWorkspaceChanged(() => {
            void this.updateWelcomeView();
        });
    }

    private async updateWelcomeView(): Promise<void> {
        const roots = await this.workspaceService.roots;
        if (roots.length === 0) {
            await this.openView({ area: 'main', activate: true });
        } else {
            await this.closeView();
        }
    }
}
