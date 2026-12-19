import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common';

@injectable()
export class SettingsWidget extends BaseWidget {
    static readonly ID = 'nexcode.settings';

    constructor(@inject(PreferenceService) private readonly preferences: PreferenceService) {
        super();
        this.id = SettingsWidget.ID;
        this.title.label = 'NEXCODE Settings';
        this.title.caption = 'Appearance and editor preferences';
        this.title.iconClass = 'codicon codicon-settings-gear';
        this.addClass('nexcode-settings-widget');

        const content = document.createElement('main');
        content.className = 'nexcode-settings-content';
        const heading = document.createElement('h2');
        heading.textContent = 'NEXCODE Settings';

        const themeLabel = document.createElement('label');
        themeLabel.textContent = 'Theme';
        const theme = document.createElement('select');
        theme.setAttribute('aria-label', 'Theme');
        for (const value of ['theia-dark', 'theia-light', 'hc-theia']) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value === 'theia-dark' ? 'Dark' : value === 'theia-light' ? 'Light' : 'High Contrast';
            theme.append(option);
        }
        theme.value = this.preferences.get('workbench.colorTheme', 'theia-dark');
        this.addEventListener(theme, 'change', () => {
            void this.preferences.set('workbench.colorTheme', theme.value, PreferenceScope.User);
        });
        themeLabel.append(theme);

        const fontLabel = document.createElement('label');
        fontLabel.textContent = 'Editor font size';
        const fontSize = document.createElement('input');
        fontSize.type = 'number';
        fontSize.min = '10';
        fontSize.max = '32';
        fontSize.step = '1';
        fontSize.setAttribute('aria-label', 'Editor font size');
        fontSize.value = String(this.preferences.get('editor.fontSize', 14));
        this.addEventListener(fontSize, 'change', () => {
            const value = Number(fontSize.value);
            if (Number.isInteger(value) && value >= 10 && value <= 32) {
                void this.preferences.set('editor.fontSize', value, PreferenceScope.User);
            }
        });
        fontLabel.append(fontSize);

        const fontFamilyLabel = document.createElement('label');
        fontFamilyLabel.textContent = 'Editor font family';
        const fontFamily = document.createElement('input');
        fontFamily.type = 'text';
        fontFamily.setAttribute('aria-label', 'Editor font family');
        fontFamily.value = this.preferences.get('editor.fontFamily', 'JetBrains Mono');
        this.addEventListener(fontFamily, 'change', () => {
            void this.preferences.set('editor.fontFamily', fontFamily.value, PreferenceScope.User);
        });
        fontFamilyLabel.append(fontFamily);

        const shortcuts = document.createElement('section');
        shortcuts.setAttribute('aria-label', 'Keyboard shortcuts');
        const shortcutsHeading = document.createElement('h3');
        shortcutsHeading.textContent = 'Keyboard shortcuts';
        const list = document.createElement('ul');
        for (const text of [
            'Explorer: Ctrl+Shift+E',
            'Search: Ctrl+Shift+F',
            'Terminal: Ctrl+Shift+~',
            'Command Palette: Ctrl+Shift+P'
        ]) {
            const item = document.createElement('li');
            item.textContent = text;
            list.append(item);
        }
        shortcuts.append(shortcutsHeading, list);

        content.append(heading, themeLabel, fontLabel, fontFamilyLabel, shortcuts);
        this.node.append(content);
    }
}
