import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { DeploymentWidget } from './deployment-widget';

@injectable()
export class DeploymentViewContribution extends AbstractViewContribution<DeploymentWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: DeploymentWidget.ID,
            widgetName: 'Deployment',
            defaultWidgetOptions: { area: 'main', rank: 220 },
            toggleCommandId: 'nexcode:deployment:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
