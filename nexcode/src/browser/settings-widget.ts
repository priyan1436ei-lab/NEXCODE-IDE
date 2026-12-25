import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget } from '@theia/core/lib/browser';
import { applyGlass, defaultGlass, glassFields, glassStorageKey, loadGlass, nexcodeThemes, themeOptions } from './nexcode-themes';
import { profileFields, parseWorkbenchProfile, workbenchPresets } from './workbench-profile';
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
        for (const { id: value, label } of themeOptions) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            theme.append(option);
        }
        theme.value = this.preferences.get('workbench.colorTheme', 'nexcode-glass-midnight');
        this.addEventListener(theme, 'change', () => {
            void this.preferences.set('workbench.colorTheme', theme.value, PreferenceScope.User);
        });
        themeLabel.append(theme);
        const gallery = document.createElement('section');
        gallery.className = 'nexcode-theme-gallery';
        gallery.setAttribute('aria-label', 'NEXCODE theme previews');
        for (const candidate of nexcodeThemes) {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.setAttribute('aria-label', 'Use ' + candidate.label);
            const preview = document.createElement('span');
            preview.className = 'nexcode-theme-preview';
            preview.setAttribute('aria-hidden', 'true');
            const palette = candidate.json.colors;
            for (const [key, value] of Object.entries({
                editor: palette['editor.background'], sidebar: palette['sideBar.background'],
                border: palette['sideBar.border'], accent: palette['textLink.foreground'],
                muted: palette['descriptionForeground']
            })) { preview.style.setProperty('--preview-' + key, value); }
            preview.append(document.createElement('i'), document.createElement('b'));
            const caption = document.createElement('span');
            caption.textContent = candidate.label;
            tile.append(preview, caption);
            const sync = (): void => tile.setAttribute('aria-pressed',
                String(this.preferences.get('workbench.colorTheme', 'nexcode-glass-midnight') === candidate.id));
            sync();
            this.toDispose.push(this.preferences.onPreferenceChanged(sync));
            this.addEventListener(tile, 'click', () => {
                void this.preferences.set('workbench.colorTheme', candidate.id, PreferenceScope.User);
            });
            gallery.append(tile);
        }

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
        this.toDispose.push(this.preferences.onPreferenceChanged(() => {
            theme.value = this.preferences.get('workbench.colorTheme', 'nexcode-glass-midnight');
            fontSize.value = String(this.preferences.get('editor.fontSize', 14));
            fontFamily.value = this.preferences.get('editor.fontFamily', 'JetBrains Mono');
        }));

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

        content.append(heading, gallery, themeLabel, this.buildGlass(), fontLabel, fontFamilyLabel, this.buildProfiles(), shortcuts);
        this.node.append(content);
    }
    private buildGlass(): HTMLElement {
        const section = document.createElement('section');
        section.className = 'nx-glass-controls';
        const heading = document.createElement('h3');
        heading.textContent = 'Liquid Glass';
        const hint = document.createElement('p');
        hint.textContent = 'Choose Glass Midnight or Glass Dawn above. These controls are saved locally, separately from editor profiles.';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        section.append(heading, hint);
        const settings = loadGlass();
        const inputs = new Map<keyof typeof settings, HTMLSelectElement>();
        const save = (): void => {
            applyGlass(settings);
            try {
                localStorage.setItem(glassStorageKey, JSON.stringify(settings));
                status.textContent = 'Glass preferences saved.';
            } catch {
                status.textContent = 'Local storage unavailable. Changes apply until you reload.';
            }
        };
        for (const { key, label, options } of glassFields) {
            const row = document.createElement('label');
            row.textContent = label;
            const select = document.createElement('select');
            select.setAttribute('aria-label', label);
            for (const [value, title] of options) select.append(new Option(title, value));
            select.value = settings[key];
            this.addEventListener(select, 'change', () => {
                settings[key] = select.value;
                save();
            });
            inputs.set(key, select);
            row.append(select);
            section.append(row);
        }
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'theia-button secondary';
        reset.textContent = 'Reset glass controls';
        this.addEventListener(reset, 'click', () => {
            Object.assign(settings, defaultGlass);
            for (const [key, select] of inputs) select.value = settings[key];
            save();
        });
        section.append(reset, status);
        return section;
    }

    private buildProfiles(): HTMLElement {
        const section = document.createElement('section');
        section.className = 'nexcode-profile-section';
        const heading = document.createElement('h3');
        heading.textContent = 'Workbench profiles';
        const info = document.createElement('p');
        info.textContent = 'Customize editor appearance and behavior. Profiles apply only to user preferences, not workspace permissions or credentials.';
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Workbench preset');
        for (const preset of workbenchPresets) {
            const option = document.createElement('option');
            option.value = preset.name;
            option.textContent = preset.name;
            select.append(option);
        }
        const json = document.createElement('textarea');
        json.rows = 12;
        json.setAttribute('aria-label', 'Workbench profile JSON');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const controls = document.createElement('div');
        controls.className = 'nexcode-profile-actions';
        const button = (text: string): HTMLButtonElement => {
            const b = document.createElement('button'); b.type = 'button'; b.className = 'theia-button'; b.textContent = text;
            controls.append(b); return b;
        };
        const load = button('Load preset');
        const capture = button('Capture current settings');
        const apply = button('Apply profile');
        const fields = document.createElement('div');
        const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
        const display = (text: string): void => {
            json.value = text;
            const profile = parseWorkbenchProfile(text);
            for (const [key, field] of Object.entries(profileFields)) {
                const input = inputs.get(key)!;
                const value = profile.preferences[key] ?? this.preferences.get(key, field.fallback);
                if (input instanceof HTMLInputElement && input.type === 'checkbox') {
                    input.checked = Boolean(value);
                } else { input.value = String(value); }
            }
        };
        for (const [key, field] of Object.entries(profileFields)) {
            const label = document.createElement('label'); label.textContent = field.label;
            let input: HTMLInputElement | HTMLSelectElement;
            if (field.choices) {
                input = document.createElement('select');
                for (const choice of field.choices) {
                    const option = document.createElement('option'); option.value = choice; option.textContent = choice; input.append(option);
                }
            } else {
                input = document.createElement('input');
                input.type = typeof field.fallback === 'boolean' ? 'checkbox' : typeof field.fallback === 'number' ? 'number' : 'text';
                if (field.min !== undefined) { input.min = String(field.min); input.max = String(field.max); }
            }
            input.setAttribute('aria-label', 'Profile ' + field.label);
            label.append(input); fields.append(label); inputs.set(key, input);
            this.addEventListener(input, 'change', () => {
                try {
                    const profile = parseWorkbenchProfile(json.value);
                    const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked
                        : typeof field.fallback === 'number' ? Number(input.value) : input.value;
                    profile.preferences[key] = value;
                    const text = JSON.stringify(profile, null, 2);
                    parseWorkbenchProfile(text);
                    json.value = text;
                    status.textContent = 'Draft updated. Apply to save.';
                } catch (error) { status.textContent = String(error); }
            });
        }
        const captureCurrent = (): void => {
            try {
                display(JSON.stringify({ schemaVersion: 1, name: 'My workbench',
                    preferences: Object.fromEntries(Object.entries(profileFields).map(([key, field]) =>
                        [key, this.preferences.get(key, field.fallback)])) }, null, 2));
                status.textContent = 'Current effective settings captured. Copy the JSON to export.';
            } catch (error) { status.textContent = 'Current settings cannot be exported: ' + String(error); }
        };
        this.addEventListener(load, 'click', () => {
            display(JSON.stringify(workbenchPresets.find(p => p.name === select.value), null, 2));
            status.textContent = 'Preset loaded as a draft.';
        });
        this.addEventListener(capture, 'click', captureCurrent);
        this.addEventListener(json, 'change', () => {
            try { display(json.value); status.textContent = 'Valid profile draft.'; }
            catch (error) { status.textContent = String(error); }
        });
        this.addEventListener(apply, 'click', async () => {
            apply.disabled = true;
            try {
                const profile = parseWorkbenchProfile(json.value);
                if (!window.confirm('Apply ' + Object.keys(profile.preferences).length + ' user preferences from "' + profile.name + '"?')) { return; }
                const previous = new Map(Object.keys(profile.preferences).map(key => [key, this.preferences.inspectInScope(key, PreferenceScope.User)]));
                const applied: string[] = [];
                try {
                    for (const [key, value] of Object.entries(profile.preferences)) {
                        await this.preferences.set(key, value, PreferenceScope.User);
                        applied.push(key);
                    }
                } catch (error) {
                    const rollbackErrors: string[] = [];
                    for (const key of applied.reverse()) {
                        try { await this.preferences.set(key, previous.get(key), PreferenceScope.User); }
                        catch { rollbackErrors.push(key); }
                    }
                    throw new Error(String(error) + (rollbackErrors.length ? ' Rollback failed: ' + rollbackErrors.join(', ') : ' Applied preferences restored.'));
                }
                display(JSON.stringify(profile, null, 2));
                status.textContent = 'Applied profile: ' + profile.name + '. Workspace overrides may take precedence.';
            } catch (error) { status.textContent = String(error); }
            finally { apply.disabled = false; }
        });
        section.append(heading, info, select, controls, fields, json, status);
        captureCurrent();
        return section;
    }
}
