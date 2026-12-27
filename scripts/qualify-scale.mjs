import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import { rgPath } from '@vscode/ripgrep';
import { LanguageAnalysisImpl } from '../nexcode/lib/node/language-analysis.js';

const root = mkdtempSync(join(tmpdir(), 'NEXCODE scale '));
try {
    const start = performance.now();
    for (let i=0; i<100; i++) {
        const dir=join(root, 'folder '+i);
        mkdirSync(dir);
        for (let j=0; j<1000; j++) writeFileSync(join(dir,j+'.ts'), 'export const value = '+(1000*i+j)+';\n');
    }
    const created = performance.now();
    const search = (...args) => execFileSync(rgPath,args,{cwd:root,encoding:'utf8',maxBuffer:16000000}).trim().split(/\r?\n/);
    assert.equal(search('--files').length,100000);
    const matches=search('-l','value = 99999;', '.');
    assert.equal(matches.length,1);
    assert.match(matches[0],/folder 99[/\\]999.ts/);
    console.log(JSON.stringify({files:100000, createMs:created-start, listAndSearchMs:performance.now()-created}));
    const engine = new LanguageAnalysisImpl();
    const samples=[];
    for (let i=0;i<501;i++) {
        const result=await engine.analyze({project:true,entry:'index.ts',files:[{path:'index.ts',text:'export const count: number = '+i+';'}]});
        assert.equal(result.diagnostics.length,0);
        if (i%100===0) { global.gc?.(); samples.push(process.memoryUsage().heapUsed); }
    }
    console.log(JSON.stringify({checks:501, heapSamples:samples,forcedGC:!!global.gc}));
    assert.ok(samples.at(-1)-samples[1]<33554432,'Unexpected retained compiler heap growth');
} finally { rmSync(root,{recursive:true,force:true}); }
