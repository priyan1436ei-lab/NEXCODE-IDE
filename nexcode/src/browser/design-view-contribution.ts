import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { DesignWidget } from './design-widget';

@injectable()
export class DesignViewContribution extends AbstractViewContribution<DesignWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: DesignWidget.ID,
            widgetName: 'Design',
            defaultWidgetOptions: { area: 'main', rank: 180 },
            toggleCommandId: 'nexcode:design:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
