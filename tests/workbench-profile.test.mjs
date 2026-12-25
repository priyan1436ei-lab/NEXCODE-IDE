import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkbenchProfile, workbenchPresets, profileFields } from '../nexcode/lib/browser/workbench-profile.js';

test('all portable presets contain valid allowlisted preferences', () => {
    assert.equal(workbenchPresets.length, 4);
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
