import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Windows release configuration targets x64 NSIS without a silent installer', async () => {
    const packageJson = JSON.parse(await readFile('electron-app/package.json', 'utf8'));
    const build = packageJson.build;
    assert.equal(build.appId, 'com.nexcode.desktop');
    assert.equal(build.productName, 'NEXCODE');
    assert.equal(build.asar, true);
    assert.equal(build.publish, null);
    assert.equal(build.win.target[0].target, 'nsis');
    assert.deepEqual(build.win.target[0].arch, ['x64']);
    assert.equal(build.nsis.oneClick, false);
    assert.equal(build.nsis.allowToChangeInstallationDirectory, true);
});

test('Electron packaging downloads and includes the integrity-pinned Node debugger plugin', async () => {
    const packageJson = JSON.parse(await readFile('electron-app/package.json', 'utf8'));
    assert.equal(packageJson.theiaPluginsDir, 'server-plugins');
    assert.equal(packageJson.theiaPlugins['ms-vscode.js-debug'],
        'https://open-vsx.org/api/ms-vscode/js-debug/1.151.0/file/ms-vscode.js-debug-1.151.0.vsix');
    assert.match(packageJson.scripts.bundle, /npm run plugins/);
    assert.match(packageJson.scripts['bundle:production'], /npm run plugins/);
    assert.ok(packageJson.build.extraResources.some(resource => resource.from === 'server-plugins'));
    const esbuild = await readFile('electron-app/esbuild.mjs', 'utf8');
    assert.match(esbuild, /THEIA_DEFAULT_PLUGINS/);
});

test('release manifest refuses missing installers and never hashes its own stale output', async t => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const dir = await mkdtemp(join(tmpdir(), 'nexcode-manifest-'));
    t.after(() => rm(dir,{recursive:true,force:true}));
    await assert.rejects(exec(process.execPath,['scripts/write-release-manifest.mjs',dir]), /build the installer/);
    const app = JSON.parse(await readFile('electron-app/package.json','utf8'));
    const name = `NEXCODE-Setup-${app.version}-x64.exe`;
    await writeFile(join(dir,name),'fixture bytes (not an installer)');
    await writeFile(join(dir,'release-manifest.json'),'old manifest');
    await exec(process.execPath,['scripts/write-release-manifest.mjs',dir]);
    const manifest = JSON.parse(await readFile(join(dir,'release-manifest.json'),'utf8'));
    assert.deepEqual(manifest.artifacts.map(a => a.file),[name]);
    assert.equal(manifest.qualification,'unverified-installer');
    assert.match(manifest.lockfileSha256, /^[a-f0-9]{64}$/);
    assert.equal(manifest.signatureVerification, 'not-performed');
    assert.equal(manifest.installedApplicationTest, 'not-performed');
    const { stdout: worktreeStatus } = await exec('git', ['status', '--porcelain', '--untracked-files=all']);
    const { stdout: head } = await exec('git', ['rev-parse', '--verify', 'HEAD']);
    assert.equal(manifest.commit, worktreeStatus.trim() ? null : head.trim());
});
