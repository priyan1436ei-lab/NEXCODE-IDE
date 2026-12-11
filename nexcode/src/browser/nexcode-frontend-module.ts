import { ContainerModule } from '@theia/core/shared/inversify';
import { NexcodeContribution } from './nexcode-contribution';

export default new ContainerModule(bind => {
    bind(NexcodeContribution).toSelf();
});
