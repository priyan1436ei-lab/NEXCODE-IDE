import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { LanguageWidget } from './language-widget';

@injectable()
export class LanguageViewContribution extends AbstractViewContribution<LanguageWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: LanguageWidget.ID,
            widgetName: 'Languages',
            defaultWidgetOptions: { area: 'left', rank: 210 },
            toggleCommandId: 'nexcode:language:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
