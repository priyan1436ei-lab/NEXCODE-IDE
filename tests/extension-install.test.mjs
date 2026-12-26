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
