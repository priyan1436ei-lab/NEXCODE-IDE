import { ContainerModule } from '@theia/core/shared/inversify';
import { ElectronMainApplicationContribution } from '@theia/core/lib/electron-main/electron-main-application';
import { session } from 'electron';
import { readNetworkMode } from '../node/managed-network';
import { allowWorkbenchRequest } from '../common/managed-network';

export default new ContainerModule(bind => {
    bind<ElectronMainApplicationContribution>(ElectronMainApplicationContribution).toConstantValue({
        async onStart() {
            if (await readNetworkMode() === 'unmanaged') return;
            // Keep the local Theia backend reachable. This filter also sees redirected requests.
            session.defaultSession.webRequest.onBeforeRequest((details, respond) => {
                respond({ cancel: !allowWorkbenchRequest(details.url) });
            });
        }
    });
});
