import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { PermissionsWidget } from './permissions-widget';

@injectable()
export class PermissionsViewContribution extends AbstractViewContribution<PermissionsWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: PermissionsWidget.ID,
            widgetName: 'Permissions',
            defaultWidgetOptions: { area: 'left', rank: 170 },
            toggleCommandId: 'nexcode:permissions:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
