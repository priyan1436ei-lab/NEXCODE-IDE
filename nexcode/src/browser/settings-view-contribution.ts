import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { SettingsWidget } from './settings-widget';

@injectable()
export class SettingsViewContribution extends AbstractViewContribution<SettingsWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: SettingsWidget.ID,
            widgetName: 'NEXCODE Settings',
            defaultWidgetOptions: { area: 'main', rank: 240 },
            toggleCommandId: 'nexcode:settings:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
