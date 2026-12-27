import { editorControls } from './editor-controls';
import { themeOptions } from './nexcode-themes';
// Portable, allowlisted presentation settings only. No commands, extensions,
// permissions, providers, credentials or executable workspace configuration.
type PreferenceValue = string | number | boolean;
type Field = { label: string; fallback: PreferenceValue; min?: number; max?: number; choices?: readonly string[] };
export const terminalFields: Record<string, Field> = {
    'terminal.integrated.fontFamily': { label: 'Terminal font family', fallback: 'Cascadia Mono, Consolas, monospace' },
    'terminal.integrated.fontSize': { label: 'Terminal font size', fallback: 14, min: 6, max: 48 },
    'terminal.integrated.cursorBlinking': { label: 'Terminal cursor blinking', fallback: false },
    'terminal.integrated.cursorStyle': { label: 'Terminal cursor shape', fallback: 'block', choices: ['block', 'line', 'underline'] }
};
export const profileFields: Record<string, Field> = {
    ...terminalFields,
    'workbench.colorTheme': { label: 'Theme', fallback: 'nexcode-slate', choices: themeOptions.map(theme => theme.id) },
    'editor.fontSize': { label: 'Font size', fallback: 14, min: 10, max: 32 },
    'editor.fontFamily': { label: 'Font family', fallback: 'JetBrains Mono' },
    'editor.tabSize': { label: 'Tab width', fallback: 4, min: 1, max: 8 },
    'editor.insertSpaces': { label: 'Insert spaces', fallback: true },
    'editor.wordWrap': { label: 'Word wrap', fallback: 'off', choices: ['off', 'on', 'wordWrapColumn', 'bounded'] },
    'editor.lineNumbers': { label: 'Line numbers', fallback: 'on', choices: ['off', 'on', 'relative', 'interval'] },
    'editor.minimap.enabled': { label: 'Minimap', fallback: true },
    'editor.fontLigatures': { label: 'Font ligatures', fallback: false },
    'editor.renderWhitespace': { label: 'Whitespace markers', fallback: 'selection', choices: ['none', 'boundary', 'selection', 'trailing', 'all'] },
    'editor.cursorStyle': { label: 'Cursor style', fallback: 'line', choices: ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin'] }
};
// Keep existing complete presets scoped to their original keys. Only explicit
// edits or captures include the additional editor behavior controls.
export const portableFields: Record<string, Field> = {
    ...profileFields,
    ...Object.fromEntries(editorControls.map(({ key, label, fallback, choices }) => [
        key, { label, fallback, choices: choices?.map(([value]) => value) }
    ]))
};
export interface WorkbenchProfile {
    schemaVersion: 1;
    name: string;
    preferences: Record<string, PreferenceValue>;
}
const unsafeText = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
const owns = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

function validateProfile(value: WorkbenchProfile): WorkbenchProfile {
    const keys = ['schemaVersion', 'name', 'preferences'];
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).length !== keys.length || !keys.every(key => owns(value, key))
        || value.schemaVersion !== 1 || typeof value.name !== 'string'
        || !value.name.trim() || value.name.length > 80 || unsafeText.test(value.name)
        || !value.preferences || typeof value.preferences !== 'object' || Array.isArray(value.preferences)) {
        throw new Error('Invalid version 1 workbench profile.');
    }
    const preferences: Record<string, PreferenceValue> = {};
    for (const [key, entry] of Object.entries(value.preferences)) {
        // Never echo arbitrary keys or values from pasted data into status messages.
        if (!owns(portableFields, key)) { throw new Error('Unsupported or invalid preference.'); }
        const field = portableFields[key];
        if (typeof entry !== typeof field.fallback
            || (typeof entry === 'number' && (!Number.isInteger(entry) || entry < field.min! || entry > field.max!))
            || (typeof entry === 'string' && (!entry.trim() || entry.length > 120 || unsafeText.test(entry)
                || (key.endsWith('.fontFamily') && /[;{}()<>\\/]/.test(entry))
                || (field.choices && !field.choices.includes(entry))))) {
            throw new Error('Unsupported or invalid preference: ' + key);
        }
        preferences[key] = entry;
    }
    if (!Object.keys(preferences).length) { throw new Error('Profile contains no preferences.'); }
    return { schemaVersion: 1, name: value.name.trim(), preferences };
}

export function parseWorkbenchProfile(text: string): WorkbenchProfile {
    if (typeof text !== 'string' || text.length > 24_000 || new TextEncoder().encode(text).length > 24_000) {
        throw new Error('Expected a profile of at most 24,000 bytes.');
    }
    const source = text.replace(/^\ufeff/, '');
    let parsed: WorkbenchProfile;
    try { parsed = JSON.parse(source); }
    catch { throw new Error('Invalid profile JSON. Check the quotes, braces and commas.'); }
    const profile = validateProfile(parsed);
    // JSON.parse silently keeps the last duplicate. For this flat schema every
    // colon outside a quoted string must correspond to one validated property.
    const fields = source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1;
    if (fields !== 3 + Object.keys(profile.preferences).length) {
        throw new Error('Duplicate profile keys are not allowed.');
    }
    return profile;
}

export function serializeWorkbenchProfile(profile: WorkbenchProfile): string {
    // Rebuild a portable object before serialization so only validated scalars leave the editor.
    return JSON.stringify(validateProfile(profile), null, 2);
}

const defaults = Object.fromEntries(Object.entries(profileFields).map(([key, field]) => [key, field.fallback]));
export const workbenchPresets: WorkbenchProfile[] = [
    { schemaVersion: 1, name: 'Balanced', preferences: { ...defaults } },
    { schemaVersion: 1, name: 'Pearl', preferences: { ...defaults, 'workbench.colorTheme': 'nexcode-pearl', 'editor.minimap.enabled': false } },
    { schemaVersion: 1, name: 'Focus', preferences: { ...defaults, 'editor.minimap.enabled': false, 'editor.wordWrap': 'on', 'editor.fontSize': 16 } },
    { schemaVersion: 1, name: 'Large text / contrast', preferences: { ...defaults, 'workbench.colorTheme': 'hc-theia', 'editor.fontSize': 21, 'terminal.integrated.fontSize': 19, 'editor.minimap.enabled': false } },
    { schemaVersion: 1, name: 'Compact review', preferences: { ...defaults, 'editor.fontSize': 12, 'editor.lineNumbers': 'relative', 'editor.renderWhitespace': 'all' } }
];

// Both presets touch the same rendering options. They leave theme, fonts,
// indentation, input behavior and all trust decisions alone.
export const renderingPresets: WorkbenchProfile[] = [
    { schemaVersion: 1, name: 'Large project', preferences: {
        'editor.minimap.enabled': false,
        'editor.wordWrap': 'off',
        'editor.renderWhitespace': 'none',
        'editor.cursorBlinking': 'solid',
        'editor.stickyScroll.enabled': false,
        'editor.smoothScrolling': false,
        'editor.selectionHighlight': false,
        'editor.bracketPairColorization.enabled': false,
        'terminal.integrated.cursorBlinking': false
    } },
    { schemaVersion: 1, name: 'Visual navigation', preferences: {
        'editor.minimap.enabled': true,
        'editor.wordWrap': 'bounded',
        'editor.renderWhitespace': 'selection',
        'editor.cursorBlinking': 'blink',
        'editor.stickyScroll.enabled': true,
        'editor.smoothScrolling': true,
        'editor.selectionHighlight': true,
        'editor.bracketPairColorization.enabled': true,
        'terminal.integrated.cursorBlinking': true
    } }
];
