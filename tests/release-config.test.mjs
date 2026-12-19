import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Windows release configuration targets x64 NSIS without a silent installer', async () => {
    const packageJson = JSON.parse(await readFile('electron-app/package.json', 'utf8'));
    const build = packageJson.build;
    assert.equal(build.appId, 'com.nexcode.desktop');
    assert.equal(build.productName, 'NEXCODE');
    assert.equal(build.asar, true);
    assert.equal(build.win.target[0].target, 'nsis');
    assert.deepEqual(build.win.target[0].arch, ['x64']);
    assert.equal(build.nsis.oneClick, false);
    assert.equal(build.nsis.allowToChangeInstallationDirectory, true);
});
