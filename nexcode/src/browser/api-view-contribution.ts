import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { ApiWidget } from './api-widget';

@injectable()
export class ApiViewContribution extends AbstractViewContribution<ApiWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: ApiWidget.ID,
            widgetName: 'API',
            defaultWidgetOptions: { area: 'main', rank: 140 },
            toggleCommandId: 'nexcode:api:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
