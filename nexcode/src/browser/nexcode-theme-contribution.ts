import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ThemeService } from '@theia/core/lib/browser/theming';
import { MonacoThemingService } from '@theia/monaco/lib/browser/monaco-theming-service';
import { nexcodeThemes } from './nexcode-themes';

@injectable()
export class NexcodeThemeContribution implements FrontendApplicationContribution {
    constructor(
        @inject(MonacoThemingService) private readonly monaco: MonacoThemingService,
        @inject(ThemeService) private readonly themes: ThemeService
    ) {}
    configure(): void {
        for (const theme of nexcodeThemes) {
            this.monaco.registerParsedTheme(theme);
        }
        const sync = (): void => {
            document.body.classList.toggle('nexcode-native-style',
                nexcodeThemes.some(theme => theme.id === this.themes.getCurrentTheme().id));
        };
        this.themes.onDidColorThemeChange(sync);
        sync();
    }
}
