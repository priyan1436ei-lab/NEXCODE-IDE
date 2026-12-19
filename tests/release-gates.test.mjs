import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('release scripts and evidence gates are declared explicitly', async () => {
    const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
    assert.equal(typeof packageJson.scripts['test:fixture'], 'string');
    assert.equal(typeof packageJson.scripts['test:desktop'], 'string');
    assert.equal(typeof packageJson.scripts['dist:win'], 'string');

    const validation = await readFile('docs/FOUNDATION_VALIDATION.md', 'utf8');
    assert.match(validation, /Windows 10 compatibility \| Not tested/);
    assert.match(validation, /Installer \/ update \/ uninstall \| Not implemented or tested/);
    assert.match(validation, /Electron packaged-runtime security \| Not yet inspected and verified/);
});
