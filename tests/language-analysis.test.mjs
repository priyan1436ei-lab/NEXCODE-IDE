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
