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
