import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
const require = createRequire(import.meta.url);

test('overridden dependency APIs remain usable by their direct consumers', () => {
    const tooltipRequire = createRequire(require.resolve('react-tooltip/package.json'));
    assert.match(tooltipRequire('uuid').v4(), /^[0-9a-f-]{36}$/i);
    const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'));
    const { minimatch, Minimatch } = builderRequire('minimatch');
    assert.ok(minimatch('src/main.ts', '**/*.ts'));
    assert.ok(new Minimatch('**/*.ts').match('src/main.ts'));
    assert.ok(builderRequire('semver').satisfies('7.8.6','^7.0.0'));
});

test('Mocha discovers and executes a real test using overridden glob', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(),'nexcode-mocha-'));
    try {
        await writeFile(path.join(folder,'fixture.test.cjs'), "describe('glob discovery',()=>it('works',()=>{}));");
        const output = execFileSync(process.execPath,[require.resolve('mocha/bin/mocha.js'),'**/*.test.cjs'],{
            cwd:folder,encoding:'utf8',timeout:15000,windowsHide:true
        });
        assert.match(output,/1 passing/);
    } finally { await rm(folder,{recursive:true,force:true}); }
});
