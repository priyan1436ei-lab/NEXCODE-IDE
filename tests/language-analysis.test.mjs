import assert from 'node:assert/strict';
import test from 'node:test';
import { LanguageAnalysisImpl } from '../nexcode/lib/node/language-analysis.js';
const service = new LanguageAnalysisImpl();
const model = 'export function total(value: number): number { return value + 1; }';
test('reports cross-file type diagnostics, hover and definitions from real TypeScript compiler', async () => {
    const text = "import { total } from './model';\nconst amount = total('wrong');";
    const result = await service.analyze({ files: [{path:'model.ts',text:model},{path:'main.ts',text}], entry:'main.ts', offset:text.lastIndexOf('total')+2 });
    assert.ok(result.diagnostics.some(d => d.code === 2345 && d.path === 'main.ts'));
    assert.ok(result.definitions.some(d => d.path === 'model.ts' && d.line === 1));
    assert.match(result.hover, /number/);
    const fixed = await service.analyze({ files:[{path:'model.ts',text:model},{path:'main.ts',text:text.replace("'wrong'",'2')}],entry:'main.ts' });
    assert.deepEqual(fixed.diagnostics, []);
});
test('returns property completion using compiler language service', async () => {
    const text = 'const value = { customProperty: 1 };\nvalue.';
    const result = await service.analyze({files:[{path:'main.ts',text}],entry:'main.ts',offset:text.length});
    assert.ok(result.completions.includes('customProperty'));
});
test('rejects path traversal, duplicates, excessive bytes and invalid cursor offsets', async () => {
    for (const request of [
        {files:[{path:'../main.ts',text:''}],entry:'../main.ts'},
        {files:[{path:'a.ts',text:''},{path:'A.ts',text:''}],entry:'a.ts'},
        {files:[{path:'a.ts',text:'x'.repeat(1048577)}],entry:'a.ts'},
        {files:[{path:'a.ts',text:''}],entry:'a.ts',offset:1},
    ]) await assert.rejects(service.analyze(request));
});
test('semantic references cross imports but exclude unrelated local names', async () => {
    const text = "import { total } from './model';\nconst amount = total(2);";
    const result = await service.analyze({files:[{path:'model.ts',text:model},{path:'main.ts',text},
        {path:'other.ts',text:'export function total() {}'}],entry:'main.ts',offset:text.lastIndexOf('total')+1});
    assert.ok(result.references.some(r => r.path === 'model.ts'));
    assert.ok(result.references.some(r => r.path === 'main.ts' && r.line === 2));
    assert.ok(!result.references.some(r => r.path === 'other.ts'));
    assert.ok(result.symbols.some(r => r.kind === 'function' && r.path === 'model.ts' && r.name === 'total'));
});
test('outline limits output and reports truncated symbols', async () => {
    const text = Array.from({length:320}, (_,i) => 'export const x'+i+' = 1;').join('\n');
    const result = await service.analyze({files:[{path:'large.ts',text}],entry:'large.ts'});
    assert.equal(result.symbols.length,300);
    assert.equal(result.truncated,true);
});

import { createRequire } from 'node:module';
const resolveModule = createRequire(import.meta.url);
test('Electron workbench ships version-aligned Theia contributions with resolvable entry points', () => {
    const { dependencies } = resolveModule('../electron-app/package.json');
    const lock = resolveModule('../package-lock.json');
    for (const name of ['debug', 'task', 'test', 'console', 'scm', 'output', 'bulk-edit',
        'file-search', 'outline-view', 'callhierarchy', 'typehierarchy']) {
        const id = '@theia/' + name;
        const manifest = resolveModule(id + '/package.json');
        assert.equal(dependencies[id], dependencies['@theia/core'], id);
        assert.equal(manifest.version, dependencies[id], id);
        assert.equal(lock.packages['node_modules/' + id].version, manifest.version, id);
        assert.ok(manifest.theiaExtensions.some(e => e.frontend), id);
        for (const entry of manifest.theiaExtensions) {
            for (const path of [entry.frontend, entry.backend].filter(Boolean)) {
                resolveModule.resolve(id + '/' + path);
            }
        }
    }
});

test('incremental checks refresh dependencies, missing imports and equal-length edits', async () => {
    const session = new LanguageAnalysisImpl();
    const main = { path: 'use.ts', text: "import { x } from './dep'; export const y: number = x;" };
    const check = async text => (await session.analyze({
        entry: main.path, files: text ? [main, { path: 'dep.ts', text }] : [main]
    })).diagnostics.map(d => d.code);
    const valid = 'export const x = 123;';
    const invalid = "export const x = 'a';";
    assert.ok((await check()).includes(2307));
    assert.deepEqual(await check(valid), []);
    assert.ok((await check(invalid)).includes(2322));
    assert.deepEqual(await check(valid), []);
    assert.ok((await check()).includes(2307));
});

test('definition navigation follows a changed re-export without stale locations', async () => {
    const session = new LanguageAnalysisImpl();
    const text = "import { total } from './index'; total(2);";
    const check = async target => {
        const result = await session.analyze({
            entry: 'main.ts', offset: text.lastIndexOf('total') + 1,
            files: [
                { path: 'main.ts', text },
                { path: 'index.ts', text: "export { total } from './" + target + "';" },
                { path: 'one.ts', text: model },
                { path: 'two.ts', text: model }
            ]
        });
        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(result.definitions.map(location => location.path), [target + '.ts']);
    };
    await check('one');
    await check('two');
    await check('one');
});

test('editor snapshots update nested same-size source edits without retaining stale symbols', async () => {
    const session = new LanguageAnalysisImpl();
    const entry = 'nested/main.ts';
    const main = {path:entry, text:"import {one} from './lib/a'; one.toFixed();"};
    for (const name of ['one', 'two', 'one']) {
        const result = await session.analyze({entry, files:[main,
            {path:'nested/lib/a.ts', text:'export const ' + name + ' = 1;'}]});
        assert.equal(result.diagnostics.some(d => d.code === 2305), name === 'two');
        const symbols = result.symbols.filter(s => s.path === 'nested/lib/a.ts');
        assert.equal(symbols.some(s => s.name === name), true);
        assert.equal(symbols.some(s => s.name === (name === 'one' ? 'two' : 'one')), false);
    }
});

test('diagnostic budget stops excess output and recovers after editing the same file', async () => {
    const session = new LanguageAnalysisImpl();
    const check = text => session.analyze({entry:'main.ts', files:[{path:'main.ts', text}]});
    const result = await check(Array.from({length:510}, (_,i) => 'missing' + i + '();').join('\n'));
    assert.equal(result.diagnostics.length, 500);
    assert.ok(result.truncated);
    assert.deepEqual((await check('Math.max(1,2);')).diagnostics, []);
});
