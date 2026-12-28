// Run after npm run prepare --workspace=nexcode on each revision.
import assert from 'node:assert/strict';
import { SourceIndex } from '../nexcode/lib/common/source-index.js';

const index = new SourceIndex();
const sources = new Map();
for (let i = 0; i < 512; i++) {
    const imports = Array.from({length:12}, (_,j) => "import './m" + ((i+j+1)%512) + "';").join('\n');
    const source = imports + '\n// ' + 'x'.repeat(16384) + 'தமிழ் 😀';
    const path = 'src/m' + i + '.ts';
    sources.set(path, source);
    index.add(path, Buffer.byteLength(source));
}
for (let i = 0; i < 1024; i++) index.add('lib/l' + i + '.ts', 12);
const overlay = new Map([['src/m0.ts', sources.get('src/m0.ts')]]);
const times = [];
for (let i = 0; i < 26; i++) {
    const start = performance.now();
    const result = await index.snapshot('src/m0.ts', overlay, async path => sources.get(path));
    const elapsed = performance.now() - start;
    assert.deepEqual(result, sources);
    if (i >= 5) times.push(elapsed);
}
times.sort((a,b) => a-b);
console.log(JSON.stringify({
    scope:'In-memory dependency snapshot, excludes disk, compiler and UI',
    modules:sources.size, imports:6144, node:process.version, measured:times.length,
    medianMs:times[10], p95Ms:times[19]
}, null, 2));
