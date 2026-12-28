import test from 'node:test';
import assert from 'node:assert/strict';
import { projectMemoryControls } from '../nexcode/lib/browser/project-memory-controls.js';
import { readNotes, saveNotes } from '../nexcode/lib/browser/project-memory.js';

const workspace = 'file:///notes-fixture';
const pass = 'fixture-only-password';

function fixture(t) {
    class Element {
        children = [];
        value = '';
        focus() { this.focused = true; }
        setAttribute() {}
        append(...nodes) { this.children.push(...nodes); }
        querySelectorAll(tag) { return this.children.filter(n => n.tag === tag); }
    }
    globalThis.document = { createElement: tag => Object.assign(new Element(), { tag }) };
    globalThis.window = { confirm: () => true };
    t.after(() => { delete globalThis.document; delete globalThis.window; });
    const files = {
        value: undefined,
        async exists() { return this.value !== undefined; },
        async read() { return { value: this.value, mtime: 1, etag: 'v1' }; },
        async create(uri, value, options) { assert.equal(options.overwrite, false); this.value = value; },
        async write(uri, value, options) { assert.equal(options.etag, 'v1'); this.value = value; },
        async delete() { this.value = undefined; }
    };
    const { panel, reset, canClose } = projectMemoryControls(files, () => workspace, new Element(), () => undefined);
    const [, , notes, password, actions, status] = panel.children;
    async function click(label, secret = pass) {
        password.value = secret;
        await actions.children.find(b => b.textContent === label).onclick();
        assert.equal(password.value, '');
        return status.textContent;
    }
    return { files, notes, click, reset, panel, canClose };
}

test('memory save requires the original passphrase and leaves edited text intact after a typo', async t => {
    const { notes, files, click, reset } = fixture(t);
    notes.value = 'first';
    assert.equal(await click('Save memory'), 'Project memory saved.');
    const original = files.value;
    reset();
    notes.value = 'second';
    assert.match(await click('Save memory', pass + 'typo'), /failed/);
    assert.equal(notes.value, 'second');
    assert.equal(files.value, original);
    assert.equal(await click('Save memory'), 'Project memory saved.');
    assert.equal(await readNotes(workspace, pass, files.value), 'second');
});

test('project notes reject stale saves and recheck deletion after confirmation', async t => {
    const { notes, files, click } = fixture(t);
    files.value = await saveNotes(workspace, pass, 'first');
    await click('Load memory');
    assert.equal(notes.value, 'first');
    notes.value = 'local';
    const external = await saveNotes(workspace, pass, 'other');
    files.value = external;
    assert.match(await click('Save memory'), /changed elsewhere/);
    assert.equal(files.value, external);
    assert.equal(notes.value, 'local');
    await click('Load memory');
    assert.equal(notes.value, 'other');
    const latest = await saveNotes(workspace, pass, 'third');
    window.confirm = () => { files.value = latest; return true; };
    assert.match(await click('Delete memory'), /changed elsewhere/);
    assert.equal(files.value, latest);
    await click('Load memory');
    assert.equal(await click('Delete memory'), 'Saved memory deleted.');
    assert.equal(files.value, undefined);
});

test('dirty project notes can cancel lock and panel close, and undoing an edit clears the warning', async t => {
    const { notes, click, panel, canClose } = fixture(t);
    const summary = panel.children[0];
    notes.value = 'keep this note';
    notes.oninput();
    assert.match(summary.textContent, /Unsaved/);
    await click('Save memory');
    assert.equal(summary.textContent, 'Project memory');
    notes.value = '';
    notes.oninput();
    assert.match(summary.textContent, /Unsaved/);
    const prompts = [];
    window.confirm = message => { prompts.push(message); return false; };
    assert.equal(canClose(), false);
    assert.equal(panel.open, true);
    assert.equal(notes.focused, true);
    notes.value = 'edited';
    notes.oninput();
    assert.match(await click('Lock memory'), /Unsaved notes kept/);
    assert.equal(notes.value, 'edited');
    assert.equal(prompts.length, 2);
    notes.value = 'keep this note';
    notes.oninput();
    assert.equal(summary.textContent, 'Project memory');
    assert.equal(canClose(), true);
    assert.match(await click('Lock memory'), /locked/);
    assert.equal(prompts.length, 2);
    assert.equal(notes.value, '');
});

test('discard confirmation never delays security resets and late saves cannot replace the new UI', async t => {
    const { notes, panel, click, canClose, reset } = fixture(t);
    notes.value = 'private';
    notes.oninput();
    window.confirm = () => assert.fail('unexpected prompt');
    const saving = click('Save memory');
    assert.equal(canClose(), false);
    reset();
    await saving;
    assert.equal(notes.value, '');
    assert.equal(panel.open, false);
    assert.equal(panel.children[0].textContent, 'Project memory');
    assert.equal(canClose(), true);
});
