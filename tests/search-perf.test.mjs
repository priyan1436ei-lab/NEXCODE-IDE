import test from 'node:test';
import assert from 'node:assert/strict';
import { SourceIndex } from '../nexcode/lib/common/source-index.js';

test('snapshot overlaps bounded sibling reads and preserves discovery order and overlays', async () => {
    const index = new SourceIndex();
    const paths = Array.from({length: 14}, (_, i) => 'file' + i + '.ts');
    for (const path of paths) index.add(path, 40);
    index.add('shared.ts', 30);
    const imports = paths.map(p => "import './" + p + "';").join('\n');
    const open = new Map([['app.ts', imports], [paths[0], 'unsaved']]);
    let active = 0, peak = 0;
    const reads = [];
    const snapshot = await index.snapshot('app.ts', open, async path => {
        reads.push(path);
        peak = Math.max(peak, ++active);
        if (path === paths[1]) await new Promise(resolve => setImmediate(resolve));
        else await Promise.resolve();
        active--;
        return path === 'shared.ts' ? "import './file1'" : "import './shared'";
    });
    assert.equal(peak, 4);
    assert.deepEqual(reads, [...paths.slice(1), 'shared.ts']);
    assert.deepEqual([...snapshot.keys()], ['app.ts', ...paths, 'shared.ts']);
    assert.equal(snapshot.get(paths[0]), 'unsaved');
});

test('snapshot checks indexed and actual byte limits before reading the next batch', async () => {
    const index = new SourceIndex();
    const limit = 12 * 1024 * 1024;
    index.add('big.ts', limit);
    const open = new Map([['app.ts', "import './big'"]]);
    await assert.rejects(index.snapshot('app.ts', open, async () => assert.fail('oversize read')), /snapshot limit/);
    const paths = ['a', 'b', 'c', 'd', 'e'];
    for (const path of paths) index.add(path + '.ts', 1);
    open.set('app.ts', paths.map(p => "import './" + p + "';").join('\n'));
    const reads = [];
    await assert.rejects(index.snapshot('app.ts', open, async path => {
        reads.push(path);
        return path === 'a.ts' ? 'é'.repeat(limit / 2) : '';
    }), /12 MiB/);
    assert.deepEqual(reads, ['a.ts', 'b.ts', 'c.ts', 'd.ts']);
});
