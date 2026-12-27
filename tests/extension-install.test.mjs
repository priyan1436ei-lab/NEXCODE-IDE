import test from 'node:test';
import assert from 'node:assert/strict';
import { approveExtension } from '../nexcode/lib/browser/extension-install.js';
test('extension installation rejects denied permissions and unsafe labels before prompting', async () => {
    for (const kind of ['network', 'install']) {
        await assert.rejects(approveExtension('vsx:example', k => k === kind ? 'deny' : 'allow', assert.fail), /permission/);
    }
    await assert.rejects(approveExtension('vsx:bad\u202e', () => 'allow', assert.fail), /Invalid/);
});
test('extension approval is explicit and checked again after the dialog', async () => {
    let mode = 'ask';
    await approveExtension('vsx:sample', () => mode, async msg => msg.includes('vsx:sample'));
    await assert.rejects(approveExtension('vsx:sample', () => 'allow', async () => false), /cancelled/);
    await assert.rejects(approveExtension('vsx:sample', () => mode, async () => {
        mode = 'deny';
        return true;
    }), /permission/);
});

import { categories, searches, filterExtensions } from '../nexcode/lib/browser/extension-catalog.js';

test('extension discovery filters only known topics and never forwards private input', () => {
    assert.ok(searches.length >= 70);
    assert.equal(new Set(searches.map(item => item.query)).size, searches.length);
    assert.equal(categories.length, 6);
    assert.deepEqual(filterExtensions('  RUST-analyzer ', 'Languages').map(item => item.query), ['rust-analyzer']);
    assert.equal(filterExtensions('rust-analyzer', 'Data').length, 0);
    assert.equal(filterExtensions('postgres data', '')[0].query, 'postgresql');
    assert.deepEqual(filterExtensions('src/private-file.ts', ''), []);
    for (const { query } of searches) assert.match(query, /^[a-z0-9 -]+$/);
});
