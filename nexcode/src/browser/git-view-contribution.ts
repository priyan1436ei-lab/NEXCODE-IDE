import { injectable } from '@theia/core/shared/inversify';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { GitWidget } from './git-widget';

@injectable()
export class GitViewContribution extends AbstractViewContribution<GitWidget> implements FrontendApplicationContribution {
    constructor() {
        super({
            widgetId: GitWidget.ID,
            widgetName: 'Git',
            defaultWidgetOptions: { area: 'left', rank: 230 },
            toggleCommandId: 'nexcode:git:toggle'
        });
    }

    async initializeLayout(_app: FrontendApplication): Promise<void> {
        await this.openView({ activate: false });
    }
}
