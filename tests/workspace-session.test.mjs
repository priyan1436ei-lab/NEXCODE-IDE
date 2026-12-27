import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionState } from '../nexcode/lib/browser/session-state.js';
import { workspaceModels, checkProviderAccess } from '../nexcode/lib/browser/model-session.js';

test('equal folder labels, return visits, trust changes and closure invalidate pending work', async () => {
    const s = new SessionState();
    const a = 'file:///one/app', b = 'file:///two/app';
    s.switchTo([a], a, true);
    const first = s.epoch;
    const finish = s.start('SQLite');
    const late = Promise.resolve().then(() => first === s.epoch);
    assert.equal(s.switchTo([a], a, true), false);
    s.switchTo([b], b, true);
    assert.deepEqual(s.tasks, []);
    const done = s.start('SQLite');
    assert.equal(finish(), false);
    assert.deepEqual(s.tasks, ['SQLite']);
    assert.equal(done(), true);
    s.switchTo([a], a, true);
    assert.equal(await late, false);
    assert.equal(s.switchTo([a], a, false), true);
    s.switchTo([], '', undefined);
    assert.equal(s.key, '');
});
test('model selections are scoped by full URI and ignore old global storage', () => {
    const map = new Map([['model','stale']]);
    const store = {getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k,v)};
    const a = workspaceModels(store, 'file:///one/app');
    const b = workspaceModels(store, 'file:///two/app');
    assert.equal(a.getItem('model'), null);
    a.setItem('model','a');
    assert.equal(b.getItem('model'), null);
    b.setItem('model','b');
    assert.equal(a.getItem('model'),'a');
});
test('provider policy honors deny and uses destination-only approval for remote requests', () => {
    const endpoint = 'https://example.org/v1?secret=private';
    assert.throws(() => checkProviderAccess({get: () => 'deny'}, endpoint, 'Send'), /denied/);
    let prompt;
    globalThis.window = {confirm: msg => { prompt = msg; return false; }};
    try {
        checkProviderAccess({get: () => 'ask'}, 'http://127.0.0.1:11434', 'Discover');
        assert.equal(prompt, undefined);
        assert.throws(() => checkProviderAccess({get: () => 'ask'}, endpoint, 'Send'), /cancelled/);
        assert.match(prompt, /example.org/);
        assert.doesNotMatch(prompt, /private/);
    } finally { delete globalThis.window; }
});

import { legacyKey, policyKey, readPolicy } from '../nexcode/lib/browser/permission-policy.js';
test('legacy grants cannot follow a developer between projects and corrupt policies fail closed', () => {
    const a = 'file:///one/app', b = 'file:///two/app';
    const map = new Map([[legacyKey, JSON.stringify({network:'deny',shell:'allow',install:'ask'})]]);
    const storage = { getItem: key => map.get(key) ?? null };
    assert.equal(readPolicy(storage,b).network, 'deny');
    assert.equal(readPolicy(storage,b).shell, 'ask');
    assert.equal(readPolicy(storage,b).install, 'deny');
    map.set(policyKey(a),JSON.stringify({shell:'allow'}));
    assert.equal(readPolicy(storage,a).shell,'allow');
    assert.equal(readPolicy(storage,b).shell,'ask');
    map.set(policyKey(a),'{broken');
    assert.ok(Object.values(readPolicy(storage,a)).every(v => v === 'deny'));
});

import { draftKey, sealDrafts, openDrafts } from '../nexcode/lib/browser/draft-codec.js';
const passphrase = 'fixture unlock phrase';
const drafts = [{path:'private-file.ts', text:'unsaved தமிழ் edits'}];
test('recovery encrypts names and text and randomizes repeat snapshots', async () => {
    const key = await draftKey(passphrase);
    const raw = await sealDrafts('project', key, drafts);
    assert.doesNotMatch(raw, /private-file|unsaved/);
    assert.notEqual(raw, await sealDrafts('project', key, drafts));
    assert.deepEqual(await openDrafts('project', passphrase, raw), drafts);
});
test('recovery rejects cross-project reads, tampering, wrong passwords and oversize snapshots', async () => {
    const key = await draftKey(passphrase);
    const raw = await sealDrafts('project', key, drafts);
    await assert.rejects(openDrafts('other', passphrase, raw));
    await assert.rejects(openDrafts('project', 'different password', raw));
    const modified = JSON.parse(raw);
    modified.body = (modified.body[0] === 'A' ? 'B' : 'A') + modified.body.slice(1);
    await assert.rejects(openDrafts('project', passphrase, JSON.stringify(modified)));
    await assert.rejects(sealDrafts('project', key, [{path:'x',text:'x'.repeat(1048577)}]));
});

test('auto and manual backups cannot be interchanged even for the same key and folder', async () => {
    const key = await draftKey(passphrase);
    const raw = await sealDrafts('auto:file:///folder', key, drafts);
    await assert.rejects(openDrafts('file:///folder', passphrase, raw));
    assert.deepEqual(await openDrafts('auto:file:///folder', passphrase, raw), drafts);
});
