import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkbenchProfile, workbenchPresets, profileFields } from '../nexcode/lib/browser/workbench-profile.js';

test('all portable presets contain valid allowlisted preferences', () => {
    assert.equal(workbenchPresets.length, 5);
    for (const preset of workbenchPresets) {
        assert.deepEqual(parseWorkbenchProfile(JSON.stringify(preset)), preset);
        assert.equal(Object.keys(preset.preferences).length, Object.keys(profileFields).length);
    }
});
test('rejects executable, secret, inherited and invalid settings in profile imports', () => {
    for (const preferences of [
        { 'terminal.integrated.shell.windows': 'evil.exe' }, { 'nexcode.apiKey': 'secret' },
        { 'editor.fontSize': 100 }, { 'editor.minimap.enabled': 'true' },
        { 'editor.wordWrap': 'invalid' }, JSON.parse('{"__proto__":{"polluted":true}}')
    ]) {
        assert.throws(() => parseWorkbenchProfile(JSON.stringify({ schemaVersion: 1, name: 'Bad', preferences })), /invalid preference/);
    }
});
test('allows a partial profile and refuses unknown top-level fields', () => {
    const profile = { schemaVersion: 1, name: 'Minimal', preferences: { 'editor.tabSize': 2 } };
    assert.deepEqual(parseWorkbenchProfile(JSON.stringify(profile)), profile);
    assert.throws(() => parseWorkbenchProfile(JSON.stringify({ ...profile, commands: ['anything'] })), /Invalid/);
});

test('original Slate and Pearl themes use readable primary text and button contrast', async () => {
    const { nexcodeThemes } = await import('../nexcode/lib/browser/nexcode-themes.js');
    const lum = color => {
        const rgb = color.match(/[a-f0-9]{2}/gi).map(x => parseInt(x, 16) / 255)
            .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const theme of nexcodeThemes) {
        const c = theme.json.colors;
        for (const [fg, bg] of [['editor.foreground','editor.background'],['sideBar.foreground','sideBar.background'],
            ['descriptionForeground','sideBar.background'],['button.foreground','button.background'],
            ['list.activeSelectionForeground','list.activeSelectionBackground']]) {
            assert.ok(contrast(c[fg], c[bg]) >= 4.5, theme.id + ': ' + fg + ' / ' + bg);
        }
    }
});
