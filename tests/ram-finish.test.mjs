import test from 'node:test';
import assert from 'node:assert/strict';
import { ProjectScanCache } from '../nexcode/lib/common/source-index.js';
import { LanguageAnalysisImpl } from '../nexcode/lib/node/language-analysis.js';

test('root scans reuse work, evict the least recent root and expire after idle', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const cache = new ProjectScanCache();
    const scan = () => Promise.resolve({});
    const first = cache.resolve('one', scan);
    const old = cache.resolve('two', scan);
    assert.equal(cache.resolve('one', scan), first);
    cache.resolve('three', scan);
    assert.equal(cache.resolve('one', scan), first);
    const current = cache.resolve('two', scan);
    assert.notEqual(current, old);
    cache.remove('two', old);
    assert.equal(cache.resolve('two', scan), current);
    t.mock.timers.tick(59999);
    assert.equal(cache.resolve('two', scan), current);
    t.mock.timers.tick(60000);
    assert.notEqual(cache.resolve('two', scan), current);
    cache.clear();
});

test('closing a compiler connection disposes its TS program immediately and refuses late work', async () => {
    const engine = new LanguageAnalysisImpl();
    const request = { entry: 'app.ts', files: [{ path: 'app.ts', text: 'export const n = 1;' }], config: '{}' };
    assert.deepEqual((await engine.analyze(request)).diagnostics, []);
    assert.ok(engine.session.service.getProgram());
    const service = engine.session.service;
    const dispose = service.dispose.bind(service);
    let calls = 0;
    service.dispose = () => { calls++; dispose(); };
    engine.dispose();
    engine.dispose();
    assert.equal(calls, 1);
    assert.equal(engine.expiry, undefined);
    assert.equal(engine.config, undefined);
    assert.equal(engine.session, undefined);
    await assert.rejects(engine.analyze(request), /connection closed/);
});
