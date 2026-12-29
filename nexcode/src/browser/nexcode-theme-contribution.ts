import { showStudios } from './studio-launcher';
import { configureToolbar, toolbarTools } from './toolbar-preferences';
import { inject, injectable } from '@theia/core/shared/inversify';
import { BoxLayout, Widget } from '@lumino/widgets';
import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import { FrontendApplication, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { ThemeService } from '@theia/core/lib/browser/theming';
import { MonacoThemingService } from '@theia/monaco/lib/browser/monaco-theming-service';
import { applyGlass, loadGlass, nexcodeThemes, glassStorageKey } from './nexcode-themes';

@injectable()
export class NexcodeThemeContribution implements FrontendApplicationContribution {
    constructor(
        @inject(CommandRegistry) private readonly commands: CommandRegistry,
        @inject(MessageService) private readonly messages: MessageService,
        @inject(MonacoThemingService) private readonly monaco: MonacoThemingService,
        @inject(ThemeService) private readonly themes: ThemeService
    ) {}
    configure(): void {
        for (const theme of nexcodeThemes) {
            this.monaco.registerParsedTheme(theme);
        }
        applyGlass(loadGlass());
        window.addEventListener('storage', e => { if (e.key === glassStorageKey || e.key === null) applyGlass(loadGlass()); });
        const sync = (): void => {
            const current = this.themes.getCurrentTheme().id;
            const glass = nexcodeThemes.find(t => t.id === current && t.id.startsWith('nexcode-glass-'));
            if (glass) document.body.dataset.nxGlass = glass.uiTheme === 'vs' ? 'dawn' : 'midnight';
            else delete document.body.dataset.nxGlass;
            document.body.classList.toggle('nexcode-native-style',
                nexcodeThemes.some(theme => theme.id === current));
        };
        this.themes.onDidColorThemeChange(sync);
        sync();
    }

    onStart(app: FrontendApplication): void {
        const layout = app.shell.layout;
        if (!(layout instanceof BoxLayout)) return;
        const bar = new Widget();
        bar.id = 'nexcode-workspace-bar';
        bar.node.setAttribute('role', 'group');
        bar.node.setAttribute('aria-label', 'Workspace shortcuts');
        const add = (icon: string, label: string, action?: () => unknown): HTMLButtonElement => {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = label;
            button.setAttribute('aria-label', label);
            const glyph = document.createElement('span');
            glyph.className = 'codicon codicon-' + icon;
            glyph.setAttribute('aria-hidden', 'true');
            button.append(glyph);
            if (action) button.onclick = async () => {
                try { await action(); }
                catch { void this.messages.error('Unable to run ' + label + '.'); }
            };
            bar.node.append(button);
            return button;
        };
        add('layout-sidebar-left', 'Toggle workspace sidebar', () =>
            app.shell.isExpanded('left') ? app.shell.collapsePanel('left') : app.shell.expandPanel('left'));
        const launcher = add('layout', 'Workspace tools', () => showStudios(this.commands, this.messages));
        launcher.className = 'nx-open-studios';
        launcher.append('Tools');
        const search = add('search', 'Search commands', () => this.commands.executeCommand('workbench.action.showCommands'));
        search.className = 'nx-command-search';
        search.append('Search commands');
        const group = document.createElement('div');
        group.className = 'nx-pinned-tools';
        bar.node.append(group);
        const buttons = new Map(toolbarTools.map(([id, label, icon]) => {
            const button = add(icon, 'Toggle ' + label + ' studio', () =>
                this.commands.executeCommand('nexcode:' + id + ':toggle'));
            group.append(button);
            return [id, button] as const;
        }));
        add('pulse', 'Project Pulse', () => this.commands.executeCommand('nexcode.pulse'));
        add('play', 'Run or compile current file', () => this.commands.executeCommand('nexcode.tools.RunorCompileCurrentFile'));
        add('extensions', 'Browse extension catalog', () => this.commands.executeCommand('nexcode.discoverExtensions'));
        const customize = add('settings', 'Customize workspace toolbar');
        add('settings-gear', 'Toggle appearance settings', () => this.commands.executeCommand('nexcode:settings:toggle'));
        configureToolbar(bar.node, customize, buttons, () => app.shell.fit());
        BoxLayout.setStretch(bar, 0);
        layout.insertWidget(1, bar);
    }
}
