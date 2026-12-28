import test from 'node:test';
import assert from 'node:assert/strict';
import { draftKey, openDrafts, sealDrafts, restoreOrder, draftRange } from '../nexcode/lib/browser/draft-codec.js';

const workspace = 'auto:file:///session-test';
const password = 'session test only';
const point = (line, character) => ({line, character});

test('encrypted selections and focus round-trip without changing preview order', async () => {
    const tabs = [
        {path: 'active.ts', text: '🌎\r\nconst answer = 42;', active: true,
            selection: {start:point(0, 2), end:point(1, 5)}},
        {path: 'second.py', text:'pass', active: false,
            selection: {start:point(0, 4), end:point(0, 4)}}
    ];
    const raw = await sealDrafts(workspace, await draftKey(password), tabs);
    assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['body', 'iv', 'salt', 'version']);
    const restored = await openDrafts(workspace, password, raw);
    assert.deepEqual(restoreOrder(restored), [tabs[1], tabs[0]]);
    assert.deepEqual(restored, tabs);
    assert.deepEqual(restoreOrder([restored[1]]), [tabs[1]]);
    await assert.rejects(openDrafts(workspace + '-other', password, raw));
});

test('legacy v1 tabs remain readable and invalid view state is refused', async () => {
    const key = await draftKey(password);
    const tabs = [{path:'old.ts', text:'a'}, {path:'empty.ts', text:''}];
    const raw = await sealDrafts(workspace, key, tabs);
    assert.deepEqual(restoreOrder(await openDrafts(workspace, password, raw)), tabs);
    await assert.rejects(sealDrafts(workspace, key, tabs.map(f => ({...f, active:true}))), /Invalid snapshot/);
    for (const start of [point(-1, 0), point(0, 0.5), point(0, 2), point(0, 1), null]) {
        await assert.rejects(sealDrafts(workspace, key, [{...tabs[0], selection:{start, end:point(0, 0)}}]), /Invalid snapshot/);
    }
});

test('backwards selections become ordered ranges without editor internals', () => {
    assert.deepEqual(draftRange({start:point(3, 1), end:point(1, 4), direction:'rtl'}),
        {start:point(1, 4), end:point(3, 1)});
    assert.equal(draftRange(undefined), undefined);
});
