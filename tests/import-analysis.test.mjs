import assert from 'node:assert/strict';
import test from 'node:test';
import { relativeImports, resolveRelativeImport } from '../nexcode/lib/browser/import-analysis.js';

test('extracts static, dynamic, re-export and require module strings from syntax, not comments', () => {
    const source = [
        "// import './comment';",
        "const text = \"require('./decoy')\";",
        "import type { T } from './types';",
        "export { feature } from './feature';",
        "const module = require('../common');",
        "const lazy = import('./lazy');",
        "import 'unrelated-package';",
        "import './types';"
    ].join('\n');
    assert.deepEqual(relativeImports(source, 'src/index.ts'), ['./types', './feature', '../common', './lazy']);
    assert.deepEqual(relativeImports(source, 'notes.md'), []);
});

test('relative import resolution blocks escapes and protected workspace metadata', () => {
    assert.equal(resolveRelativeImport('src/a.ts', '../common'), 'common');
    assert.equal(resolveRelativeImport('src/a.ts', '../../outside'), undefined);
    assert.equal(resolveRelativeImport('src/a.ts', '../.GIT/config'), undefined);
    assert.equal(resolveRelativeImport('src/a.ts', 'package'), undefined);
});
