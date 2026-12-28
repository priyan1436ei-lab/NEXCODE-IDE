import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkbenchProfile, serializeWorkbenchProfile, workbenchPresets, profileFields } from '../nexcode/lib/browser/workbench-profile.js';

test('all portable presets contain valid allowlisted preferences', () => {
    assert.equal(workbenchPresets.length, 5);
    for (const preset of workbenchPresets) {
        assert.deepEqual(parseWorkbenchProfile(JSON.stringify(preset)), preset);
        assert.equal(Object.keys(preset.preferences).length, Object.keys(profileFields).length);
    }
});
test('rejects executable, secret, inherited and invalid settings in profile imports', () => {
    for (const preferences of [
        { 'terminal.integrated.shell.windows': 'evil.exe' }, { 'nexcode.apiKey': 'secret' },
        { 'editor.fontSize': 100 }, { 'editor.minimap.enabled': 'true' },
        { 'editor.wordWrap': 'invalid' }, JSON.parse('{"__proto__":{"polluted":true}}')
    ]) {
        assert.throws(() => parseWorkbenchProfile(JSON.stringify({ schemaVersion: 1, name: 'Bad', preferences })), /invalid preference/);
    }
});
test('allows a partial profile and refuses unknown top-level fields', () => {
    const profile = { schemaVersion: 1, name: 'Minimal', preferences: { 'editor.tabSize': 2 } };
    assert.deepEqual(parseWorkbenchProfile(JSON.stringify(profile)), profile);
    assert.throws(() => parseWorkbenchProfile(JSON.stringify({ ...profile, commands: ['anything'] })), /Invalid/);
});

test('original Slate and Pearl themes use readable primary text and button contrast', async () => {
    const { nexcodeThemes } = await import('../nexcode/lib/browser/nexcode-themes.js');
    const lum = color => {
        const rgb = color.match(/[a-f0-9]{2}/gi).map(x => parseInt(x, 16) / 255)
            .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
        return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const theme of nexcodeThemes) {
        const c = theme.json.colors;
        for (const [fg, bg] of [['editor.foreground','editor.background'],['sideBar.foreground','sideBar.background'],
            ['descriptionForeground','sideBar.background'],['button.foreground','button.background'],
            ['list.activeSelectionForeground','list.activeSelectionBackground']]) {
            assert.ok(contrast(c[fg], c[bg]) >= 4.5, theme.id + ': ' + fg + ' / ' + bg);
        }
    }
});

test('portable profile round trip preserves Unicode and quoted font lists', () => {
    const profile = { schemaVersion: 1, name: 'தமிழ்: "Focus"', preferences: {
        'editor.fontFamily': 'Consolas, "Courier New", monospace', 'editor.insertSpaces': false
    } };
    assert.deepEqual(parseWorkbenchProfile('\ufeff' + serializeWorkbenchProfile(profile)), profile);
    assert.throws(() => serializeWorkbenchProfile({ ...profile, preferences: { 'api.key': 'hidden' } }), /invalid preference/);
    assert.throws(() => serializeWorkbenchProfile({ ...profile, preferences: { 'editor.tabSize': NaN } }), /invalid preference/);
});

test('duplicate JSON keys, including escaped equivalents, are rejected', () => {
    for (const text of [
        '{"schemaVersion":1,"name":"A","name":"B","preferences":{"editor.tabSize":4}}',
        String.raw`{"schemaVersion":1,"name":"A","preferences":{"editor.tabSize":4,"editor.tabSiz\u0065":2}}`
    ]) assert.throws(() => parseWorkbenchProfile(text), /Duplicate/);
});

test('profiles reject prompt controls, CSS functions, excess bytes and untrusted error text', () => {
    const profile = { schemaVersion: 1, name: 'Valid', preferences: { 'editor.tabSize': 2 } };
    for (const name of ['Focus\nApprove now', 'Focus\u202e', 'Focus\u2069']) {
        assert.throws(() => parseWorkbenchProfile(JSON.stringify({ ...profile, name })), /Invalid/);
    }
    for (const font of ['url(example)', 'Mono; color:red', 'Mono\u2028Bold']) {
        assert.throws(() => serializeWorkbenchProfile({ ...profile, preferences: { 'editor.fontFamily': font } }), /invalid preference/);
    }
    assert.throws(() => parseWorkbenchProfile('語'.repeat(8001)), /24,000/);
    for (const text of ['{"secret-value":', JSON.stringify({ ...profile, preferences: { 'secret-value': 1 } })]) {
        assert.throws(() => parseWorkbenchProfile(text), error => !error.message.includes('secret-value'));
    }
});

import { readProfiles, saveDraft } from '../nexcode/lib/browser/saved-profiles.js';
import { parseToolbar, toolbarTools } from '../nexcode/lib/browser/toolbar-preferences.js';

test('saved drafts enforce limits and require overwrite confirmation', () => {
    let raw = null;
    const storage = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
    const draft = JSON.stringify(workbenchPresets[0]);
    assert.equal(saveDraft(storage, draft, ' Reader ', assert.fail), 'Reader');
    const snapshot = raw;
    assert.equal(saveDraft(storage, JSON.stringify(workbenchPresets[1]), 'Reader', () => false), undefined);
    assert.equal(raw, snapshot);
    assert.throws(() => saveDraft(storage, draft, '   ', assert.fail));
    for (let i=1; i<20; i++) saveDraft(storage, draft, 'Profile ' + i, assert.fail);
    assert.throws(() => saveDraft(storage, draft, 'Overflow', assert.fail));
    assert.equal(readProfiles(storage).length, 20);
    raw = '[{"schemaVersion":1,"name":"Bad","preferences":{"terminal.command":"unsafe"}}]';
    assert.throws(() => readProfiles(storage));
});
test('toolbar settings resolve only known command identifiers', () => {
    assert.equal(new Set(toolbarTools.map(([id]) => id)).size, 13);
    assert.deepEqual(parseToolbar('{broken'), parseToolbar(null));
    assert.deepEqual(parseToolbar('{"density":"compact","pinned":["api","api","arbitrary"]}'),
        {density:'compact', pinned:['api']});
});

test('terminal presentation profiles exclude commands, environment and unsafe fonts', () => {
    const profile = { schemaVersion: 1, name: 'Console', preferences: {
        'terminal.integrated.fontSize': 18, 'terminal.integrated.fontFamily': 'Cascadia Mono, monospace',
        'terminal.integrated.cursorBlinking': true, 'terminal.integrated.cursorStyle': 'underline'
    } };
    assert.deepEqual(parseWorkbenchProfile(serializeWorkbenchProfile(profile)), profile);
    for (const preferences of [
        { 'terminal.integrated.fontFamily': 'url(https://example.com/font)' },
        { 'terminal.integrated.fontSize': 49 }, { 'terminal.integrated.fontSize': 0 },
        { 'terminal.integrated.env.windows': 'unsupported' }, { 'terminal.integrated.cursorStyle': 'bar' },
        { 'terminal.integrated.cursorBlinking': 'true' }
    ]) assert.throws(() => serializeWorkbenchProfile({ ...profile, preferences }), /invalid preference/);
});

test('agent typography accepts local choices and ignores invalid or legacy fields', async () => {
    const { defaultGlass, loadGlass } = await import('../nexcode/lib/browser/nexcode-themes.js');
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    let raw = JSON.stringify({ accent: 'mint' });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => raw } });
    try {
        assert.deepEqual(loadGlass(), { ...defaultGlass, accent: 'mint' });
        raw = JSON.stringify({ agentFace: 'mono', agentSize: '16', agentSpacing: 'relaxed' });
        assert.deepEqual(loadGlass(), { ...defaultGlass, ...JSON.parse(raw) });
        raw = JSON.stringify({ agentFace: 'url(example)', agentSize: '1', agentSpacing: 'untrusted' });
        assert.deepEqual(loadGlass(), defaultGlass);
    } finally {
        if (before) Object.defineProperty(globalThis, 'localStorage', before);
        else delete globalThis.localStorage;
    }
});

import { ProfileSync, profileEndpoint } from '../nexcode/lib/browser/profile-sync.js';

test('HTTPS sync rejects credentials in URLs and refuses non-profile content before upload', async t => {
    for (const url of ['http://example.org/a.json','https://a:b@example.org/a.json','https://example.org/a.json?token=abc'])
        assert.throws(() => profileEndpoint(url));
    const sync = new ProfileSync(async () => 'unmanaged');
    const fetch = t.mock.method(globalThis,'fetch',async () => new Response('x'.repeat(24001)));
    const signal = new AbortController().signal;
    await assert.rejects(sync.transfer('https://example.org/a.json','',signal,'{"password":"secret"}'));
    assert.equal(fetch.mock.callCount(),0);
    await assert.rejects(sync.transfer('https://example.org/a.json','',signal), /24 KB/);
});

test('profile uploads use conditional writes and never reuse a token', async t => {
    const sync = new ProfileSync(async () => 'unmanaged');
    const signal = new AbortController().signal;
    const url = 'https://example.org/a.json';
    const draft = serializeWorkbenchProfile(workbenchPresets[0]);
    const requests = [];
    t.mock.method(globalThis,'fetch',async (_, opts) => {
        requests.push(opts);
        if (requests.length === 3) return new Response('',{status:412});
        return new Response(draft,{headers: {ETag:'"v1"'}});
    });
    await sync.transfer(url,'once',signal,draft);
    assert.equal(requests[0].headers.get('If-None-Match'),'*');
    assert.equal(requests[0].headers.get('Authorization'),'Bearer once');
    assert.equal(requests[0].redirect,'error');
    assert.equal(await sync.transfer(url,'',signal),draft);
    assert.equal(requests[1].headers.has('Authorization'),false);
    await assert.rejects(sync.transfer(url,'',signal,draft), /changed/);
    assert.equal(requests[2].headers.get('If-Match'),'"v1"');
    await sync.transfer('https://example.org/b.json','',signal,draft);
    assert.equal(requests[3].headers.get('If-None-Match'),'*');
});

test('sync honors managed policy and cancellation before sending any bytes', async t => {
    const fetch = t.mock.method(globalThis,'fetch',async () => assert.fail('Unexpected transfer'));
    const url = 'https://example.org/a.json';
    const controller = new AbortController();
    for (const mode of ['deny','local-only',undefined]) {
        const sync = new ProfileSync(async () => mode);
        await assert.rejects(sync.transfer(url,'test',controller.signal), /Administrator/);
    }
    const waiting = Promise.withResolvers();
    const pending = new ProfileSync(() => waiting.promise).transfer(url,'test',controller.signal);
    controller.abort();
    waiting.resolve('unmanaged');
    await assert.rejects(pending, {name:'AbortError'});
    assert.equal(fetch.mock.callCount(),0);
});
