import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('release gate runs production desktop smoke and checks installer artifacts', async () => {
    const root = JSON.parse(await readFile('package.json', 'utf8'));
    const app = JSON.parse(await readFile('electron-app/package.json', 'utf8'));
    const workflow = await readFile('.github/workflows/windows-build.yml', 'utf8');
    assert.match(app.version, /^\d+\.\d+\.\d+/);
    assert.notEqual(app.version, '0.0.0');
    assert.match(app.scripts.bundle, /--mode development/);
    assert.match(app.scripts['bundle:production'], /--mode production/);
    assert.match(root.scripts['dist:win'], /build:electron:production/);
    assert.match(root.scripts['dist:win'], /--publish never/);
    assert.match(root.scripts['test:desktop:production'], /build:electron:production/);
    const stages = ['npm ci', 'npm run test:fixture', 'npm run verify:fixture',
        'npm run qualify:dependencies', 'npm run test:desktop:production', 'npm run dist:win'];
    const positions = stages.map(stage => workflow.indexOf('run: ' + stage));
    assert.ok(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1])));
    assert.match(workflow, /if-no-files-found: error/);
});

test('Windows update policy rejects unsigned, prerelease and malformed packages', async () => {
    const source = await readFile('scripts/update-windows.ps1', 'utf8');
    assert.ok(source.includes('Assert-UpdateManifest $manifest'));
    assert.ok(source.includes('Install-Verified $PreviousInstaller $current'));
    if (process.platform === 'win32') {
        const { execFileSync } = await import('node:child_process');
        execFileSync('pwsh.exe', ['-NoProfile','-NonInteractive','-File','scripts/test-update-policy.ps1']);
    }
});
