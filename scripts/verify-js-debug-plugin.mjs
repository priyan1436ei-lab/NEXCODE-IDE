import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const expectedSha256 = 'd2192e1dc0475330b306f637e286189981f54ab498655e746a4d81aa3758a4a1';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginPath = path.join(root, 'electron-app', 'server-plugins', 'ms-vscode.js-debug.vsix');

let metadata;
try {
    metadata = await lstat(pluginPath);
} catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new Error('Node debugger VSIX is missing. Run the Electron plugins build step first.');
    }
    throw error;
}
if (!metadata.isFile()) {
    throw new Error('Node debugger VSIX must be a regular file.');
}

const digest = createHash('sha256').update(await readFile(pluginPath)).digest('hex');
if (digest !== expectedSha256) {
    throw new Error(`Node debugger VSIX integrity check failed: expected ${expectedSha256}, got ${digest}.`);
}

const require = createRequire(import.meta.url);
const theiaRequire = createRequire(require.resolve('@theia/ffmpeg/package.json'));
const unzipper = theiaRequire('unzipper');
const archive = await unzipper.Open.file(pluginPath);
const manifestEntry = archive.files.find(file => file.path === 'extension/package.json');
if (!manifestEntry || manifestEntry.uncompressedSize > 1024 * 1024) {
    throw new Error('Node debugger VSIX has no bounded extension manifest.');
}
const chunks = [];
for await (const chunk of manifestEntry.stream()) {
    chunks.push(chunk);
}
const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const expectedManifest = {
    publisher: 'ms-vscode',
    name: 'js-debug',
    version: '1.151.0',
    license: 'MIT',
};
for (const [field, expected] of Object.entries(expectedManifest)) {
    if (manifest[field] !== expected) {
        throw new Error(`Node debugger VSIX manifest ${field} mismatch: expected ${expected}, got ${manifest[field]}.`);
    }
}
if (manifest.engines?.vscode !== '^1.80.0'
    || !['node', 'pwa-node'].every(type => manifest.contributes?.debuggers?.some(debuggerType => debuggerType.type === type))
    || !['onDebugResolve:node', 'onDebugResolve:pwa-node'].every(event => manifest.activationEvents?.includes(event))
    || manifest.capabilities?.untrustedWorkspaces?.supported !== 'limited'
    || !['workspaceTrust', 'tunnels', 'browser'].every(api => manifest.enabledApiProposals?.includes(api))) {
    throw new Error('Node debugger VSIX manifest does not match the qualified Node debugger contract.');
}
console.log('Verified ms-vscode.js-debug 1.151.0 VSIX SHA-256.');
