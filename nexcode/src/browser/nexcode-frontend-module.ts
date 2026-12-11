import { ContainerModule } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution, bindViewContribution } from '@theia/core/lib/browser';
import { WidgetFactory } from '@theia/core/lib/browser/widget-manager';
import { RequirementsViewContribution } from './requirements-view-contribution';
import { RequirementsWidget } from './requirements-widget';
import '../../src/browser/requirements-widget.css';

export default new ContainerModule(bind => {
    bind(RequirementsWidget).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(({ container }) => ({
        id: RequirementsWidget.ID,
        createWidget: () => container.get(RequirementsWidget)
    })).inSingletonScope();
    bindViewContribution(bind, RequirementsViewContribution);
    bind(FrontendApplicationContribution).toService(RequirementsViewContribution);
});
