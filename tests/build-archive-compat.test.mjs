import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';

const require = createRequire(import.meta.url);

test('Theia FFmpeg can stream a selected entry through the overridden unzipper', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-zip-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const zip = path.join(dir, 'fixture.zip');
    // Small synthetic archive; this is not a real FFmpeg binary.
    await writeFile(zip, Buffer.from('UEsDBBQAAAAIAMhtmV2hIuKhGwAAABkAAAAOAAAAYmluL2ZmbXBlZy5kbGzzc41w9ndxVShJLS5RSMusKCktSlXIz8upBABQSwECFAMUAAAACADIbZldoSLioRsAAAAZAAAADgAAAAAAAAAAAAAAgAEAAAAAYmluL2ZmbXBlZy5kbGxQSwUGAAAAAAEAAQA8AAAARwAAAAAA', 'base64'));
    const ffmpegRequire = createRequire(require.resolve('@theia/ffmpeg/package.json'));
    const unzipper = ffmpegRequire('unzipper');
    const archive = await unzipper.Open.file(zip);
    const entry = archive.files.find(file => file.path.endsWith('ffmpeg.dll'));
    assert.ok(entry);
    const output = path.join(dir, 'ffmpeg.dll');
    await pipeline(entry.stream(), createWriteStream(output));
    assert.equal(await readFile(output, 'utf8'), 'NEXCODE test fixture only');
});

test('electron-builder and node-gyp resolve a compatible tar create/extract API', async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-tar-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const builderTar = createRequire(require.resolve('app-builder-lib/package.json'))('tar');
    const gypTar = createRequire(require.resolve('node-gyp/package.json'))('tar');
    await mkdir(path.join(dir, 'package'));
    await mkdir(path.join(dir, 'extract'));
    await writeFile(path.join(dir, 'package', 'fixture.txt'), 'synthetic tar payload');
    const archive = path.join(dir, 'fixture.tar.gz');
    await builderTar.create({ cwd: dir, file: archive, gzip: true }, ['package']);
    await gypTar.extract({ cwd: path.join(dir, 'extract'), file: archive, strip: 1, filter: name => name.endsWith('fixture.txt') });
    assert.equal(await readFile(path.join(dir, 'extract', 'fixture.txt'), 'utf8'), 'synthetic tar payload');
});

test('node-gyp streamed archive input matches the native download extraction path', async t => {
    const { createReadStream } = await import('node:fs');
    const { Readable } = await import('node:stream');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-stream-tar-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const gypRequire = createRequire(require.resolve('node-gyp/package.json'));
    const tar = gypRequire('tar');
    assert.equal(typeof require('node-gyp')().commands.rebuild, 'function');
    await mkdir(path.join(dir, 'package'));
    await mkdir(path.join(dir, 'extract'));
    await writeFile(path.join(dir, 'package', 'fixture.txt'), 'streamed payload');
    const archive = path.join(dir, 'fixture.tar.gz');
    await tar.create({ cwd: dir, file: archive, gzip: true }, ['package']);
    await pipeline(createReadStream(archive), async source => {
        // Same async iterator contract used by node-gyp 13's HTTP header extraction.
        await tar.extract({ input: Readable.from(source).iterator({ destroyOnReturn: false }),
            cwd: path.join(dir, 'extract'), strip: 1, filter: name => name.endsWith('fixture.txt') });
    });
    assert.equal(await readFile(path.join(dir, 'extract', 'fixture.txt'), 'utf8'), 'streamed payload');
});
