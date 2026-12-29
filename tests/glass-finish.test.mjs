import assert from 'node:assert/strict';
import test from 'node:test';
import { applyGlass, defaultGlass, glassFields, glassStorageKey, loadGlass } from '../nexcode/lib/browser/nexcode-themes.js';

test('lighting and shape migrate independently, reject unknown values and reset in place', t => {
    let raw = '{"accent":"mint","shape":"arbitrary","lighting":null}';
    const dataset = { nxGlass: 'dawn' };
    globalThis.document = { body: { dataset } };
    globalThis.localStorage = { getItem(key) { assert.equal(key, glassStorageKey); return raw; } };
    t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
    assert.deepEqual(loadGlass(), { ...defaultGlass, accent: 'mint' });
    for (const [lighting] of glassFields.find(item => item.key === 'lighting').options) {
        for (const [shape] of glassFields.find(item => item.key === 'shape').options) {
            raw = JSON.stringify({ lighting, shape });
            applyGlass(loadGlass());
            assert.equal(dataset.nxLighting, lighting);
            assert.equal(dataset.nxShape, shape);
            assert.equal(dataset.nxGlass, 'dawn');
        }
    }
    applyGlass(defaultGlass);
    assert.equal(dataset.nxLighting, 'aurora');
    assert.equal(dataset.nxShape, 'soft');
});

test('glass spacing is restored and invalid spacing falls back to regular', t => {
    const dataset = {};
    globalThis.document = { body: { dataset } };
    t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
    for (const density of ['compact', 'roomy', 'regular', 'invalid']) {
        globalThis.localStorage = { getItem: () => JSON.stringify({ density, material: 'clear' }) };
        applyGlass(loadGlass());
        assert.equal(dataset.nxDensity, density === 'invalid' ? 'regular' : density);
        assert.equal(dataset.nxMaterial, 'clear');
    }
});

test('tab shape, reflections and motion migrate independently and reset', t => {
    const dataset = {};
    globalThis.document = { body: { dataset } };
    t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
    for (const tabs of ['line','pill','classic']) {
        for (const motion of ['system','reduced','quick','smooth']) {
            globalThis.localStorage = { getItem: () => JSON.stringify({ tabs, motion, reflection:'bright' }) };
            applyGlass(loadGlass());
            assert.equal(dataset.nxTabs, tabs);
            assert.equal(dataset.nxMotion, motion);
            assert.equal(dataset.nxReflection, 'bright');
        }
    }
    globalThis.localStorage = { getItem: () => '{"tabs":"unknown","reflection":"bad","motion":"always"}' };
    assert.deepEqual(loadGlass(), defaultGlass);
    applyGlass(defaultGlass);
    assert.equal(dataset.nxTabs, 'pill');
    assert.equal(dataset.nxReflection, 'soft');
});
