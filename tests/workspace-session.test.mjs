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

import { legacyKey, policyKey, readPolicy, restrictPolicy } from '../nexcode/lib/browser/permission-policy.js';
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

import { memoryName, saveNotes, readNotes, memoryLimit } from '../nexcode/lib/browser/project-memory.js';
test('project memory is encrypted, bound to the full root and separated from editor snapshots', async () => {
    const folder = 'file:///one/demo';
    const other = 'file:///two/demo';
    const note = 'Login convention • தமிழ்';
    const raw = await saveNotes(folder, passphrase, note);
    assert.doesNotMatch(raw, /Login|demo|தமிழ்/);
    assert.match(await memoryName(folder), /^nexcode-memory-[0-9a-f]{64}\.enc$/);
    assert.notEqual(await memoryName(folder), await memoryName(other));
    assert.equal(await readNotes(folder, passphrase, raw), note);
    await assert.rejects(readNotes(other, passphrase, raw));
    await assert.rejects(readNotes(folder, 'wrong passphrase', raw));
    await assert.rejects(openDrafts(folder, passphrase, raw));
});
test('memory refuses missing workspace, oversized notes, empty notes and short passphrases', async () => {
    await assert.rejects(memoryName(''));
    await assert.rejects(saveNotes('folder', passphrase, 'x'.repeat(memoryLimit + 1)));
    await assert.rejects(saveNotes('folder', passphrase, '  '));
    await assert.rejects(saveNotes('folder', 'short', 'note'));
});

test('operation summaries and timing history stay bounded during bursts and clear on trust changes', () => {
    const s = new SessionState();
    s.switchTo(['file:///a'], 'a', true);
    const jobs = Array.from({length: 10000}, (_, i) => s.start('task ' + i));
    assert.equal(s.count, 10000);
    assert.equal(s.summary().length, 7);
    assert.equal(s.summary()[6], '+9994 more');
    for (const finish of jobs.slice(0, -1)) finish(true);
    assert.equal(s.history.length, 12);
    assert.match(s.history[0], /^task 9998 · rejected · \d+ ms$/);
    s.clearHistory();
    assert.equal(s.history.length, 0);
    assert.equal(s.count, 1);
    s.start('query')();
    assert.match(s.history[0], /finished/);
    s.switchTo(['file:///a'], 'a', false);
    assert.equal(jobs.at(-1)(), false);
    assert.equal(s.count, 0);
    assert.deepEqual(s.history, []);
});

test('activity distinguishes failed assertions from a rejected operation', () => {
    const state = new SessionState();
    state.start('Running tests')(false, { passed: 3, failed: 1 });
    assert.match(state.history[0], /^Running tests · 3 passed, 1 failed · \d+ ms$/);
    state.start('Agent tests')(true);
    assert.match(state.history[0], /^Agent tests · rejected · \d+ ms$/);
    state.clearHistory();
    assert.deepEqual(state.history, []);
});

test('bulk permission restrictions preserve denials and never expand workspace access', () => {
    const policy = readPolicy({getItem: () => null}, 'file:///demo');
    policy.shell = 'allow';
    const review = restrictPolicy(policy, 'review');
    assert.equal(policy.shell, 'allow');
    assert.equal(review.shell, 'ask');
    assert.equal(review.install, 'deny');
    assert.equal(review.network, 'ask');
    assert.deepEqual(restrictPolicy(review, 'review'), review);
    const denied = restrictPolicy(review, 'deny');
    assert.equal(Object.keys(denied).length, 8);
    assert.ok(Object.values(denied).every(mode => mode === 'deny'));
    assert.deepEqual(restrictPolicy(denied, 'review'), denied);
});
