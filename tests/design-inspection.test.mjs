import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePreviewSelection } from '../nexcode/lib/browser/design-inspection.js';

test('accepts bounded component metadata and ignores executable or unsafe source hints', () => {
    assert.deepEqual(parsePreviewSelection({type:'nexcode:component-selected', tag:'BUTTON', label:'Save', sourceHint:'src/App.tsx'}), {tag:'button', label:'Save', sourceHint:'src/App.tsx'});
    assert.equal(parsePreviewSelection({type:'run-command', tag:'script', label:'anything'}), undefined);
    assert.deepEqual(parsePreviewSelection({type:'nexcode:component-selected', tag:'p', label:'text', sourceHint:'../outside'}), {tag:'p', label:'text'});
    assert.equal(parsePreviewSelection({type:'nexcode:component-selected', tag:'div', label:'x'.repeat(241)}), undefined);
});
