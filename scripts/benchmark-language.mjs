import { performance } from 'node:perf_hooks';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
import { LanguageAnalysisImpl } from '../nexcode/lib/node/language-analysis.js';
const service = new LanguageAnalysisImpl();
const files = Array.from({ length: 24 }, (_, i) => ({ path: 'module' + i + '.ts', text: 'export const v' + i + ': number = ' + i + ';' }));
const entry = { path: 'main.ts', text: files.map((file,i) => 'import { v'+i+' } from "./'+file.path.slice(0,-3)+'";').join('\n') + '\nexport const sum = '+files.map((_,i)=>'v'+i).join('+')+';' };
const request = { files:[...files,entry], entry:entry.path };
const samples = [];
const warmups = 10;
const measured = 50;
let firstCheckMs, cpuStart, initialHeapBytes, peakHeapBytes = 0;
for (let i = 0; i < warmups + measured; i++) {
    if (i === warmups) {
        global.gc?.();
        initialHeapBytes = process.memoryUsage().heapUsed;
        cpuStart = process.cpuUsage();
    }
    files[0].text = "export const v0: number = " + i + ";";
    const start = performance.now();
    const result = await service.analyze(request);
    if (i === 0) firstCheckMs = performance.now() - start;
    if (result.diagnostics.length) throw new Error('Benchmark fixture has unexpected diagnostics');
    if (i >= warmups) {
        samples.push(performance.now() - start);
        peakHeapBytes = Math.max(peakHeapBytes, process.memoryUsage().heapUsed);
    }
}
const cpuTime = process.cpuUsage(cpuStart);
global.gc?.();
const finalHeapBytes = process.memoryUsage().heapUsed;
const sorted = [...samples].sort((a,b) => a - b);
const report = {
    schemaVersion: 2,
    scope: 'incremental TypeScript analysis with one changed module per check',
    revision: execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim(),
    worktreeDirty: execFileSync('git', ['status','--porcelain'], {encoding:'utf8'}).trim().length > 0,
    sourceSha256: createHash('sha256').update(await readFile('nexcode/src/node/language-analysis.ts')).digest('hex'),
    platform: process.platform, architecture: process.arch, node: process.version, cpu: cpus()[0]?.model,
    lockfileSha256: createHash('sha256').update(await readFile('package-lock.json')).digest('hex'),
    files: request.files.length, firstCheckMs, warmups, samplesMs: samples,
    medianMs: (sorted[measured/2 - 1] + sorted[measured/2]) / 2,
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1],
    cpuMs: (cpuTime.system + cpuTime.user) / 1000,
    heapScope: 'Node heapUsed, sampled after each measured check, not desktop RSS',
    explicitGC: !!global.gc, initialHeapBytes, peakHeapBytes, finalHeapBytes
};
await mkdir('release-evidence',{recursive:true});
await writeFile('release-evidence/language-benchmark.json', JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
