import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const distDir = path.resolve(process.argv[2] ?? 'dist');
const release = JSON.parse(await readFile(new URL('../electron-app/package.json', import.meta.url), 'utf8'));
const expectedName = `NEXCODE-Setup-${release.version}-x64.exe`;
const entries = await readdir(distDir, { withFileTypes: true });
const installers = entries.filter(entry => entry.isFile() && entry.name === expectedName);
if (installers.length !== 1) {
    throw new Error(`Expected exactly one ${expectedName}; build the installer before writing a release manifest.`);
}
const filePath = path.join(distDir, expectedName);
const info = await lstat(filePath);
if (!info.isFile() || info.isSymbolicLink() || info.size === 0) {
    throw new Error('Installer must be a nonempty regular file.');
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
}
const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { encoding: 'utf8', windowsHide: true });
const gitStatus = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'],
    { encoding: 'utf8', windowsHide: true });
const cleanWorktree = gitStatus.status === 0 && gitStatus.stdout.trim() === '';
const commit = cleanWorktree && git.status === 0 ? git.stdout.trim() : null;
const lock = await readFile(new URL('../package-lock.json', import.meta.url));
const manifest = {
    schemaVersion: 1,
    product: 'NEXCODE',
    platform: 'win32-x64',
    version: release.version,
    generatedAt: new Date().toISOString(),
    qualification: 'unverified-installer',
    commit,
    buildToolchain: { node: process.version, platform: process.platform, architecture: process.arch },
    lockfileSha256: createHash('sha256').update(lock).digest('hex'),
    signatureVerification: 'not-performed',
    installedApplicationTest: 'not-performed',
    artifacts: [{ file: expectedName, sha256: hash.digest('hex'), bytes: info.size }]
};
await writeFile(path.join(distDir, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Release manifest written for 1 installer; installation qualification remains separate.');
