import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { RequirementsWidget } from './requirements-widget';

@injectable()
export class RequirementsViewContribution extends AbstractViewContribution<RequirementsWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: RequirementsWidget.ID,
            widgetName: 'Requirements',
            defaultWidgetOptions: { area: 'left', rank: 120 },
            toggleCommandId: 'nexcode:requirements:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
