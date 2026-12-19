import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { AgentWidget } from './agent-widget';

@injectable()
export class AgentViewContribution extends AbstractViewContribution<AgentWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: AgentWidget.ID,
            widgetName: 'Agent',
            defaultWidgetOptions: { area: 'main', rank: 160 },
            toggleCommandId: 'nexcode:agent:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
