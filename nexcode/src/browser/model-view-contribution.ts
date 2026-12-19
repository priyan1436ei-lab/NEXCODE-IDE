import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { ModelWidget } from './model-widget';

@injectable()
export class ModelViewContribution extends AbstractViewContribution<ModelWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: ModelWidget.ID,
            widgetName: 'Models',
            defaultWidgetOptions: { area: 'left', rank: 150 },
            toggleCommandId: 'nexcode:model:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
