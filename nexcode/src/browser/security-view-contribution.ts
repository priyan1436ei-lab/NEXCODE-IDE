import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { SecurityWidget } from './security-widget';

@injectable()
export class SecurityViewContribution extends AbstractViewContribution<SecurityWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: SecurityWidget.ID,
            widgetName: 'Security',
            defaultWidgetOptions: { area: 'left', rank: 180 },
            toggleCommandId: 'nexcode:security:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
