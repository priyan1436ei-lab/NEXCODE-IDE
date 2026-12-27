import test from 'node:test';
import assert from 'node:assert/strict';
import { editorControls } from '../nexcode/lib/browser/editor-controls.js';
import { renderingPresets, workbenchPresets, parseWorkbenchProfile, serializeWorkbenchProfile } from '../nexcode/lib/browser/workbench-profile.js';
import { saveDraft, readProfiles } from '../nexcode/lib/browser/saved-profiles.js';

test('rendering presets have matching scopes and leave fonts, theme and indentation alone', () => {
    const [large, visual] = renderingPresets;
    assert.deepEqual(Object.keys(large.preferences).sort(), Object.keys(visual.preferences).sort());
    for (const preset of renderingPresets) {
        assert.deepEqual(parseWorkbenchProfile(serializeWorkbenchProfile(preset)), preset);
        for (const key of Object.keys(preset.preferences)) assert.doesNotMatch(key, /font|theme|indent|tabsize|insertspaces/i);
    }
    assert.equal(large.preferences['editor.cursorBlinking'], 'solid');
    assert.equal(large.preferences['editor.minimap.enabled'], false);
    assert.equal(visual.preferences['editor.stickyScroll.enabled'], true);
    for (const preset of workbenchPresets) assert.ok(!('editor.cursorBlinking' in preset.preferences));
});

test('named captures preserve editor controls and reject unsupported values', () => {
    const preferences = Object.fromEntries(editorControls.map(c => [c.key, c.fallback]));
    const draft = { schemaVersion: 1, name: 'My preferences', preferences };
    let raw = null;
    const store = {getItem: () => raw, setItem: (_, value) => { raw = value; }};
    saveDraft(store, serializeWorkbenchProfile(draft), draft.name, assert.fail);
    assert.deepEqual(readProfiles(store), [draft]);
    for (const field of editorControls) {
        assert.throws(() => serializeWorkbenchProfile({ ...draft, preferences: { [field.key]: 'bad' }}));
    }
    assert.throws(() => serializeWorkbenchProfile({ ...draft, preferences: { 'editor.command': 'open' }}));
});
