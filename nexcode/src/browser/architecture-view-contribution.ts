import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { ArchitectureWidget } from './architecture-widget';

@injectable()
export class ArchitectureViewContribution extends AbstractViewContribution<ArchitectureWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: ArchitectureWidget.ID,
            widgetName: 'Architecture',
            defaultWidgetOptions: { area: 'left', rank: 130 },
            toggleCommandId: 'nexcode:architecture:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
