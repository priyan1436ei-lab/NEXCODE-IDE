import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { DatabaseWidget } from './database-widget';

@injectable()
export class DatabaseViewContribution extends AbstractViewContribution<DatabaseWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: DatabaseWidget.ID,
            widgetName: 'Database',
            defaultWidgetOptions: { area: 'main', rank: 190 },
            toggleCommandId: 'nexcode:database:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
