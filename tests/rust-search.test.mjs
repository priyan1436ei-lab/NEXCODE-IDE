import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { Container } = require('@theia/core/shared/inversify');
const { ILogger } = require('@theia/core');
const { BundledResourceProvider } = require('@theia/core/lib/node');
const { RawProcessFactory } = require('@theia/process/lib/node');
const { SearchInWorkspaceServer } = require('@theia/search-in-workspace/lib/common/search-in-workspace-interface');

function server(factory) {
    const container = new Container();
    container.bind(ILogger).toConstantValue({ debug() {} });
    container.bind(BundledResourceProvider).toConstantValue({ resolveExternalPath: async x => x });
    container.bind(RawProcessFactory).toConstantValue(factory);
    container.load(require('@theia/search-in-workspace/lib/node/search-in-workspace-backend-module').default);
    container.load(require('../nexcode/lib/node/database-backend-module').default);
    return container.get(SearchInWorkspaceServer);
}

test('bundled Rust search bounds dense files and preserves literal flags, Unicode and regex', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-rg-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await writeFile(path.join(dir, 'example.ts'), '--தமிழ் 123\n'.repeat(3000));
    const search = server(() => { throw new Error('Unexpected process'); });
    const query = (needle, options) => execFileSync(search.rgPath,
        [...search.getArgs(options), needle, dir], { encoding: 'utf8' })
        .trim().split('\n').map(line => JSON.parse(line)).filter(item => item.type === 'match');
    const rows = query('--தமிழ்', { maxResults: 3 });
    assert.equal(rows.length, 3);
    assert.equal(rows[0].data.submatches[0].match.text, '--தமிழ்');
    assert.equal(query('1[23]3', { useRegExp: true, maxResults: 1 }).length, 1);
    assert.ok(!search.getArgs({ multiline: true, maxResults: 2 }).some(x => x.startsWith('--max-count')));
});

test('disconnect stops active searches and UTF-8 decoding handles split code points', () => {
    const outputStream = new PassThrough();
    let stopped = 0;
    const search = server(() => ({
        outputStream, errorStream: new PassThrough(), onClose() {}, onError() {}, kill() { stopped++; }
    }));
    search.rawProcessFactory({});
    const text = Buffer.from('அ');
    outputStream.write(text.subarray(0, 1));
    outputStream.write(text.subarray(1));
    assert.equal(outputStream.read(), 'அ');
    search.dispose();
    search.dispose();
    assert.equal(stopped, 1);
    assert.throws(() => search.rawProcessFactory({}), /closed/);
});
