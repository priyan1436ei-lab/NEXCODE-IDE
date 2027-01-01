import { StudioWidget } from './studio-widget';
import { SecurityService } from '../common/security-service';
import { ProfileSync, profileEndpoint } from './profile-sync';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';
import { attachSavedProfiles } from './saved-profiles';
import { editorControls } from './editor-controls';
import { inject, injectable } from '@theia/core/shared/inversify';
import { applyGlass, defaultGlass, glassFields, glassStorageKey, loadGlass, nexcodeThemes, themeOptions } from './nexcode-themes';
import { terminalFields, portableFields, parseWorkbenchProfile, serializeWorkbenchProfile, renderingPresets, workbenchPresets } from './workbench-profile';
import { PreferenceScope, PreferenceService } from '@theia/core/lib/common';

@injectable()
export class SettingsWidget extends StudioWidget {
    static readonly ID = 'nexcode.settings';

    constructor(@inject(SecurityService) private readonly securityService: SecurityService,
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(PreferenceService) private readonly preferences: PreferenceService) {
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

        content.append(heading, gallery, themeLabel, this.buildGlass(), fontLabel, fontFamilyLabel, this.buildTerminal(), this.buildEditorControls(), this.buildProfiles(), shortcuts);
        this.node.append(content);
    }
    private buildGlass(): HTMLElement {
        const section = document.createElement('section');
        section.className = 'nx-glass-controls';
        const heading = document.createElement('h3');
        heading.textContent = 'Liquid Glass';
        const hint = document.createElement('p');
        hint.textContent = 'Select a Glass theme above, then pick a look or adjust individual controls. The three presets keep your text size, spacing and motion preferences.';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        section.append(heading, hint);
        const settings = loadGlass();
        const inputs = new Map<keyof typeof settings, HTMLSelectElement>();
        const looks = document.createElement('div');
        looks.className = 'nx-looks';
        looks.setAttribute('role', 'group');
        looks.setAttribute('aria-label', 'Glass presets');
        section.append(looks);
        const presets = [
            { name: 'Lagoon', hint: 'Clear · Deep glow', values: { accent: 'mint', material: 'clear', depth: 'deep', lighting: 'tide', shape: 'round', tabs: 'pill', reflection: 'bright' } },
            { name: 'Iris', hint: 'Frosted · Soft light', values: { accent: 'violet', material: 'frosted', depth: 'prism', lighting: 'aurora', shape: 'soft', tabs: 'pill', reflection: 'soft' } },
            { name: 'Graphite', hint: 'Solid · Low effects', values: { accent: 'blue', material: 'solid', depth: 'quiet', lighting: 'neutral', shape: 'square', tabs: 'line', reflection: 'flat' } }
        ];
        const indicators = presets.map(({name, hint, values}) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.look = name;
            button.setAttribute('aria-label', 'Apply ' + name + ' look');
            const swatch = document.createElement('span');
            swatch.setAttribute('aria-hidden', 'true');
            const caption = document.createElement('small');
            caption.textContent = hint;
            button.append(swatch, name, caption);
            looks.append(button);
            button.onclick = () => {
                Object.assign(settings, values);
                for (const [key, select] of inputs) select.value = settings[key];
                save();
            };
            return () => button.setAttribute('aria-pressed', String(
                (Object.keys(values) as (keyof typeof values)[]).every(key => settings[key] === values[key])));
        });
        const updateLooks = () => indicators.forEach(update => update());
        updateLooks();
        const save = (message = 'Glass preferences saved.'): void => {
            updateLooks();
            applyGlass(settings);
            try {
                localStorage.setItem(glassStorageKey, JSON.stringify(settings));
                status.textContent = message;
            } catch {
                status.textContent = 'Local storage unavailable. Changes apply until you reload.';
            }
        };
        const slotKey = glassStorageKey + '.personal';
        const slot = document.createElement('div');
        slot.className = 'nx-personal-look';
        slot.setAttribute('role', 'group');
        slot.setAttribute('aria-label', 'Personal glass look');
        const description = document.createElement('span');
        const slotTitle = document.createElement('strong');
        slotTitle.textContent = 'My look';
        const summary = document.createElement('small');
        summary.setAttribute('role', 'status');
        description.append(slotTitle, summary);
        const store = document.createElement('button');
        store.type = 'button';
        store.className = 'theia-button secondary';
        store.textContent = 'Save my look';
        store.title = 'Save all Liquid Glass settings on this device, including text size, spacing and motion.';
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'theia-button';
        restore.textContent = 'Apply my look';
        restore.title = 'Restore saved Liquid Glass settings. The current color theme stays selected.';
        slot.append(description, store, restore);
        section.append(slot);
        // Copy only known appearance fields. Never merge raw local storage into settings.
        const readLook = (): typeof settings | undefined => {
            restore.disabled = true;
            let raw: string | null;
            try { raw = localStorage.getItem(slotKey); }
            catch {
                summary.textContent = 'Local storage unavailable.';
                return;
            }
            if (raw === null) {
                summary.textContent = 'Save all glass controls on this device.';
                return;
            }
            try {
                const data = JSON.parse(raw);
                if (!data || typeof data !== 'object' || Array.isArray(data)
                    || Object.keys(data).length !== glassFields.length) throw new Error();
                const result = { ...defaultGlass };
                for (const { key, options } of glassFields) {
                    if (!Object.prototype.hasOwnProperty.call(data, key)
                        || !options.some(([value]) => data[key] === value)) throw new Error();
                    result[key] = data[key];
                }
                const accent = glassFields.find(field => field.key === 'accent')?.options.find(([id]) => id === result.accent);
                summary.textContent = [accent?.[1], result.material, result.uiSize + ' px'].join(' · ');
                restore.disabled = false;
                return result;
            } catch {
                summary.textContent = 'Invalid saved look. Save again to replace it.';
                return;
            }
        };
        readLook();
        this.addEventListener(store, 'click', () => {
            try {
                const previous = readLook();
                if (previous && glassFields.some(({key}) => previous[key] !== settings[key])
                    && !window.confirm('Replace your saved glass look on this device?')) return;
                localStorage.setItem(slotKey, JSON.stringify(settings));
                if (readLook()) summary.textContent = 'Saved · ' + summary.textContent;
            } catch {
                summary.textContent = 'Save failed. Check local storage access.';
            }
        });
        this.addEventListener(restore, 'click', () => {
            const look = readLook();
            if (!look) return;
            Object.assign(settings, look);
            for (const [key, select] of inputs) select.value = settings[key];
            save('Saved look applied.');
            summary.textContent = 'Applied · ' + summary.textContent;
        });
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
        const sync = (event: StorageEvent) => {
            if (event.key === slotKey || event.key === null) readLook();
            if (event.key !== glassStorageKey && event.key !== null) return;
            Object.assign(settings, loadGlass());
            updateLooks();
            for (const [key, select] of inputs) select.value = settings[key];
            status.textContent = 'Appearance updated from another window.';
        };
        window.addEventListener('storage', sync);
        this.toDispose.push({ dispose: () => window.removeEventListener('storage', sync) });
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'theia-button secondary';
        reset.textContent = 'Reset glass controls';
        this.addEventListener(reset, 'click', () => {
            Object.assign(settings, defaultGlass);
            for (const [key, select] of inputs) select.value = settings[key];
            save();
        });
        const sample = document.createElement('p');
        sample.className = 'nx-agent-sample';
        sample.textContent = 'Agent preview · Review changes before applying them.';
        section.append(sample, reset, status);
        return section;
    }

    private buildTerminal(): HTMLElement {
        const panel = document.createElement('section');
        panel.className = 'nx-terminal-controls';
        const title = document.createElement('h3');
        title.textContent = 'Terminal appearance';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const preview = document.createElement('pre');
        preview.textContent = 'PS C:\\Workspace> git status';
        preview.className = 'nx-terminal-sample';
        panel.append(title, preview);
        for (const [key, field] of Object.entries(terminalFields)) {
            const row = document.createElement('div');
            row.className = 'nx-editor-option';
            const label = document.createElement('label');
            label.textContent = field.label;
            const input = field.choices ? document.createElement('select') : document.createElement('input');
            if (input instanceof HTMLSelectElement) {
                for (const choice of field.choices!) input.append(new Option(choice, choice));
            } else {
                input.type = typeof field.fallback === 'boolean' ? 'checkbox' : typeof field.fallback === 'number' ? 'number' : 'text';
                if (field.min !== undefined) { input.min = String(field.min); input.max = String(field.max); }
            }
            input.setAttribute('aria-label', field.label);
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'theia-button secondary';
            reset.textContent = 'Reset';
            reset.setAttribute('aria-label', 'Reset ' + field.label);
            const sync = (): void => {
                const value = this.preferences.get(key, field.fallback);
                if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === true;
                else input.value = String(value);
                if (key.endsWith('.fontFamily')) preview.style.fontFamily = String(value);
                if (key.endsWith('.fontSize')) preview.style.fontSize = value + 'px';
                reset.disabled = input.disabled || this.preferences.inspectInScope(key, PreferenceScope.User) === undefined;
            };
            const save = async (clear: boolean): Promise<void> => {
                if (input.disabled) return;
                const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked :
                    typeof field.fallback === 'number' ? Number(input.value) : input.value;
                reset.disabled = input.disabled = true;
                try {
                    if (!clear) serializeWorkbenchProfile({ schemaVersion: 1, name: 'Terminal', preferences: { [key]: value } });
                    await this.preferences.set(key, clear ? undefined : value, PreferenceScope.User);
                    status.textContent = field.label + (clear ? ' reset.' : ' saved.');
                } catch {
                    status.textContent = 'Could not save ' + field.label + '. Check the value and your settings file.';
                } finally {
                    input.disabled = false;
                    sync();
                }
            };
            this.addEventListener(input, 'change', () => void save(false));
            this.addEventListener(reset, 'click', () => void save(true));
            this.toDispose.push(this.preferences.onPreferenceChanged(event => {
                if (event.preferenceName === key) sync();
            }));
            sync();
            label.append(input);
            row.append(label, reset);
            panel.append(row);
        }
        panel.append(status);
        return panel;
    }

    private buildEditorControls(): HTMLElement {
        const panel = document.createElement('section');
        panel.className = 'nx-editor-controls';
        const heading = document.createElement('h3');
        heading.textContent = 'Editor behavior';
        const hint = document.createElement('p');
        hint.textContent = 'Changes save to your user settings. Reset removes only the selected override. Workspace and language settings can take priority.';
        const search = document.createElement('input');
        search.type = 'search';
        search.placeholder = 'Filter by name or preference key';
        search.setAttribute('aria-label', 'Filter editor controls');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        panel.append(heading, hint, search, status);
        const rows = new Map<string, HTMLDivElement>();
        const updates = new Map<string, () => void>();
        for (const { key, label, fallback, choices } of editorControls) {
            const row = document.createElement('div');
            row.className = 'nx-editor-option';
            const field = document.createElement('label');
            field.textContent = label;
            const control = choices ? document.createElement('select') : document.createElement('input');
            if (control instanceof HTMLSelectElement) {
                for (const [value, caption] of choices!) control.append(new Option(caption, value));
            } else control.type = 'checkbox';
            control.setAttribute('aria-label', label);
            control.title = key;
            field.append(control);
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'theia-button secondary';
            reset.textContent = 'Reset';
            reset.setAttribute('aria-label', 'Reset ' + label);
            row.append(field, reset);
            panel.append(row);
            rows.set((key + ' ' + label).toLowerCase(), row);
            const sync = (): void => {
                const user = this.preferences.inspectInScope<string | boolean>(key, PreferenceScope.User);
                const value = user ?? this.preferences.inspectInScope<string | boolean>(key, PreferenceScope.Default) ?? fallback;
                if (control instanceof HTMLInputElement) control.checked = value === true;
                else control.value = String(value);
                reset.disabled = control.disabled || user === undefined;
            };
            updates.set(key, sync);
            sync();
            const save = async (value: boolean | string | undefined): Promise<void> => {
                if (control.disabled) return;
                control.disabled = reset.disabled = true;
                try {
                    await this.preferences.set(key, value, PreferenceScope.User);
                    status.textContent = label + (value === undefined ? ' reset.' : ' saved.');
                } catch {
                    status.textContent = 'Could not update ' + label + '. Check your user settings file.';
                } finally {
                    control.disabled = false;
                    sync();
                }
            };
            this.addEventListener(control, 'change', () => {
                if (control instanceof HTMLInputElement) void save(control.checked);
                else if (choices?.some(([value]) => value === control.value)) void save(control.value);
            });
            this.addEventListener(reset, 'click', () => { void save(undefined); });
        }
        this.toDispose.push(this.preferences.onPreferenceChanged(event => updates.get(event.preferenceName)?.()));
        this.addEventListener(search, 'input', () => {
            const query = search.value.trim().toLowerCase();
            let count = 0;
            for (const [name, row] of rows) {
                row.hidden = !name.includes(query);
                if (!row.hidden) count++;
            }
            status.textContent = count ? count + ' of ' + rows.size + ' controls shown.' : 'No matching editor controls.';
        });
        return panel;
    }

    private buildProfiles(): HTMLElement {
        const section = document.createElement('section');
        section.className = 'nexcode-profile-section';
        const heading = document.createElement('h3');
        heading.textContent = 'Workbench profiles';
        const info = document.createElement('p');
        info.textContent = 'Capture and save your current settings before switching. Large project reduces editor effects. Visual navigation enables extra cues. Both preserve fonts and theme. Profiles only change user preferences.';
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Workbench preset');
        const presets = [...workbenchPresets, ...renderingPresets];
        for (const preset of presets) {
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
        const draftSummary = document.createElement('p');
        draftSummary.setAttribute('aria-live', 'polite');
        const fields = document.createElement('div');
        const inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
        const display = (text: string): void => {
            const profile = parseWorkbenchProfile(text);
            json.value = text;
            const count = Object.keys(profile.preferences).length;
            draftSummary.textContent = profile.name + ' · ' + count + ' settings in draft. Fields marked “unchanged” are excluded until edited.';
            for (const [key, field] of Object.entries(portableFields)) {
                const input = inputs.get(key)!;
                input.parentElement!.classList.toggle('nx-omitted', !(key in profile.preferences));
                const value = profile.preferences[key] ?? this.preferences.get(key, field.fallback);
                if (input instanceof HTMLInputElement && input.type === 'checkbox') {
                    input.checked = Boolean(value);
                } else { input.value = String(value); }
            }
        };
        for (const [key, field] of Object.entries(portableFields)) {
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
                    const text = serializeWorkbenchProfile(profile);
                    display(text);
                    status.textContent = 'Draft updated. Apply to save.';
                } catch (error) { status.textContent = String(error); }
            });
        }
        const captureCurrent = (): void => {
            try {
                display(serializeWorkbenchProfile({ schemaVersion: 1, name: 'My workbench',
                    preferences: Object.fromEntries(Object.entries(portableFields).map(([key, field]) =>
                        [key, this.preferences.get(key, field.fallback)])) }));
                status.textContent = 'Current effective settings captured. Copy the JSON to export.';
            } catch (error) { status.textContent = 'Current settings cannot be exported: ' + String(error); }
        };
        this.addEventListener(load, 'click', () => {
            display(JSON.stringify(presets.find(p => p.name === select.value), null, 2));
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
                        if (previous.get(key) === value) continue;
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
                display(serializeWorkbenchProfile(profile));
                status.textContent = 'Applied profile: ' + profile.name + '. Workspace overrides may take precedence.';
            } catch (error) { status.textContent = String(error); }
            finally { apply.disabled = false; }
        });
        section.append(heading, info, select, controls, draftSummary, status, fields, json);
        attachSavedProfiles(section, json, display, status);
        const panel = document.createElement('details');
        const syncSummary = document.createElement('summary');
        syncSummary.textContent = 'Sync profile over HTTPS';
        const url = document.createElement('input');
        url.type = 'url';
        url.placeholder = 'https://your-server/profile.json';
        url.setAttribute('aria-label', 'Profile storage URL');
        const token = document.createElement('input');
        token.type = 'password';
        token.autocomplete = 'off';
        token.placeholder = 'Optional one-use bearer token';
        token.setAttribute('aria-label', 'Profile bearer token');
        const pull = button('Download draft');
        const push = button('Upload draft');
        panel.append(syncSummary, url, token, pull, push);
        section.append(panel);
        const createSync = () => new ProfileSync(() => this.securityService.managedNetworkMode());
        let sync = createSync();
        let pending: AbortController | undefined;
        const reset = () => {
            pending?.abort();
            token.value = '';
            sync = createSync();
        };
        this.toDispose.push(this.permissions.onDidChange(reset));
        this.toDispose.push(this.session.onDidSwitch(reset));
        this.toDispose.push({ dispose: reset });
        url.oninput = reset;
        const transfer = async (upload: boolean) => {
            if (pending) return;
            const controller = new AbortController();
            pending = controller;
            const timeout = setTimeout(() => controller.abort(), 20000);
            pull.disabled = push.disabled = true;
            try {
                const endpoint = profileEndpoint(url.value);
                const before = json.value;
                if (this.permissions.get('network') === 'deny' || (token.value && this.permissions.get('secret') === 'deny'))
                    throw new Error('Profile sync denied by network or secret permissions.');
                if (!window.confirm((upload ? 'Upload the visible draft to ' : 'Replace your draft from ') + endpoint +
                    (token.value ? ' using the entered bearer token?' : '?'))) return;
                const draft = await sync.transfer(endpoint, token.value, controller.signal, upload ? before : undefined);
                if (draft !== undefined) {
                    if (json.value !== before) { reset(); throw new Error('Draft changed during download. Retry.'); }
                    display(draft);
                }
                status.textContent = upload ? 'Profile uploaded.' : 'Downloaded. Review the draft before applying.';
            } catch (error) { status.textContent = String(error); }
            finally {
                clearTimeout(timeout);
                pending = undefined;
                token.value = '';
                pull.disabled = push.disabled = false;
            }
        };
        pull.onclick = () => void transfer(false);
        push.onclick = () => void transfer(true);
        captureCurrent();
        return section;
    }
}
