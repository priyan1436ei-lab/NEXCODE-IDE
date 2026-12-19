import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { ParallelWidget } from './parallel-widget';

@injectable()
export class ParallelViewContribution extends AbstractViewContribution<ParallelWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: ParallelWidget.ID,
            widgetName: 'Parallel Reality',
            defaultWidgetOptions: { area: 'main', rank: 200 },
            toggleCommandId: 'nexcode:parallel:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
