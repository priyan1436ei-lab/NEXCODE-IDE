import { SourceIndex } from "../nexcode/lib/common/source-index.js";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
    const paths = search('--files');
    assert.equal(paths.length,100000);
    const matches=search('-l','value = 99999;', '.');
    assert.equal(matches.length,1);
    assert.match(matches[0],/folder 99[/\\]999.ts/);
    console.log(JSON.stringify({files:100000, createMs:created-start, listAndSearchMs:performance.now()-created}));
    const engine = new LanguageAnalysisImpl();
    const index = new SourceIndex();
    for (const path of paths) index.add(path.replaceAll('\\','/'), 0);
    assert.equal(index.paths.size, 100000);
    const entry = 'folder 0/0.ts';
    const overlay = new Map([[entry, "import {value} from '../folder 99/999'; const bad: string = value;"]]);
    const graph = await index.snapshot(entry, overlay, async path => readFileSync(join(root,path),'utf8'));
    assert.equal(graph.size, 2);
    const analysis = await engine.analyze({project:true, entry, files:[...graph].map(([path,text])=>({path,text}))});
    assert.ok(analysis.diagnostics.some(d=>d.code===2322), JSON.stringify(analysis.diagnostics));
    console.log({indexed:index.paths.size, compilerFiles:graph.size, detected:'TS2322'});
    const samples=[];
    for (let i=0;i<501;i++) {
        const result=await engine.analyze({project:true,entry:'index.ts',files:[{path:'index.ts',text:'export const count: number = '+i+';'}]});
        assert.equal(result.diagnostics.length,0);
        if (i%100===0) { global.gc?.(); samples.push(process.memoryUsage().heapUsed); }
    }
    console.log(JSON.stringify({checks:501, heapSamples:samples,forcedGC:!!global.gc}));
    assert.ok(samples.at(-1)-samples[1]<33554432,'Unexpected retained compiler heap growth');
} finally { rmSync(root,{recursive:true,force:true}); }
