import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { createServer } from 'node:http';
import { _electron as electron } from 'playwright';
import { TestExecutionServiceImpl } from '../nexcode/lib/node/test-execution-service.js';

const require = createRequire(import.meta.url);

async function openWorkbench(t, location, configDir, resuming = false) {
    const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-e2e-'));
    const app = await electron.launch({
        // Use Playwright's project Electron loader. Explicit executablePath is
        // for packaged apps and leaves its debugging flags in process.argv.
        args: [
            // Theia skips argv[1] as the application entry point. Putting a switch
            // first made the bootstrap script look like a workspace argument.
            path.resolve('electron-app/lib/backend/electron-main.js'),
            `--user-data-dir=${userDataDir}`
        ],
        cwd: process.cwd(),
        // Electron user data and Theia user preferences have separate locations.
        env: { ...process.env, THEIA_CONFIG_DIR: configDir ?? path.join(userDataDir, 'theia-config') },
        timeout: 60_000
    });
    // Playwright releases the Electron handle as soon as the process exits.
    const child = app.process();
    t.after(async () => {
        // An unsaved editor may hold Electron open after an assertion fails.
        // Terminate only this test's isolated child, and still fail the test.
        let timer;
        if (child.exitCode !== null || child.signalCode !== null) {
            await cleanupDirectory(userDataDir);
            return;
        }
        try {
            await Promise.race([app.close(), new Promise((_, reject) => {
                timer = setTimeout(() => {
                    if (child.exitCode === null && child.signalCode === null) {
                        try {
                            if (process.platform === 'win32') {
                                execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {timeout:15000, windowsHide:true});
                            } else child.kill('SIGKILL');
                        } catch (error) { reject(error); return; }
                    }
                    reject(new Error('Desktop fixture failed to close within 15 seconds'));
                }, 15000);
            })]);
        } finally {
            clearTimeout(timer);
        }
        await new Promise(resolve => setTimeout(resolve, 500));
        await cleanupDirectory(userDataDir);
    });
    await app.evaluate(({ dialog }, location) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [location] });
    }, location);

    const page = await app.firstWindow();
    const window = await app.browserWindow(page);
    await window.evaluate(win => win.setSize(1280, 850));
    if (!resuming) await page.getByRole('button', { name: 'Create Project' }).waitFor({ timeout: 60_000 });
    return { app, page };
}

async function runPaletteCommand(page, input, label) {
    // fill() replaces the command prefix too. Without it, the picker searches files.
    await input.fill('>' + label);
    await page.locator('.quick-input-list .monaco-list-row').filter({ hasText: label }).first().click();
    await input.waitFor({ state: 'hidden', timeout: 30000 });
}

async function savedModel(page) {
    return page.evaluate(() => {
        const key = Object.keys(localStorage).find(k => k.startsWith('nexcode.ai-model-selection.v1:'));
        return key ? localStorage.getItem(key) : null;
    });
}

async function cleanupDirectory(directory) {
    for (let attempt = 0; attempt < 10; attempt++) {
        try {
            await rm(directory, { recursive: true, force: true });
            return;
        } catch (error) {
            if (error.code !== 'EBUSY' && error.code !== 'EPERM') {
                throw error;
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }
    await rm(directory, { recursive: true, force: true });
}

async function waitForPath(filePath, expectedExists = true) {
    let exists = false;
    for (let attempt = 0; attempt < 30; attempt++) {
        try {
            await access(filePath);
            exists = true;
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
            exists = false;
        }
        if (exists === expectedExists) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(exists, expectedExists, `Expected ${filePath} to ${expectedExists ? 'exist' : 'be absent'}`);
}

// Theia selects the query on activation. Paste atomically after focus,
// then send a non-editing keyup to start its debounced search.
async function enterWorkspaceQuery(input, query) {
    await input.click();
    await input.fill(query);
    await input.press('End');
    assert.equal(await input.inputValue(), query);
}

test('benchmark desktop startup and a 5000-file workspace', { timeout: 240_000 }, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'nexcode-perf-'));
    t.after(() => cleanupDirectory(root));
    const marker = 'NEXCODEPERF5000';
    await writeFile(path.join(root, 'entry.ts'), 'export const entry = 42;');
    for (let i = 0; i < 50; i++) {
        const dir = path.join(root, 'group-' + i);
        await mkdir(dir);
        await Promise.all(Array.from({ length: i === 49 ? 99 : 100 }, (_, j) =>
            writeFile(path.join(dir, 'unit-' + i + '-' + j + '.ts'),
                'export const value = ' + j + ';\n' + (i === 49 && j === 98 ? '// ' + marker : ''))));
    }
    const start = performance.now();
    const { app, page } = await openWorkbench(t, root);
    const report = {
        revision: process.env.GITHUB_SHA, platform: process.platform, logicalCPUs: os.cpus().length,
        files: 5000, freshProfileToWelcomeMs: Math.round(performance.now() - start),
        scope: 'Electron app.getAppMetrics only. Working sets may share pages. CPU is summed over reported processes since the previous sample.',
        samples: []
    };
    const sample = async phase => {
        const processes = await app.evaluate(({ app }) => app.getAppMetrics().map(p => ({
            type: p.type, workingSetKiB: p.memory.workingSetSize, cpu: p.cpu.percentCPUUsage
        })));
        const sum = key => processes.reduce((total, p) => total + p[key], 0);
        report.samples.push({ phase, elapsedMs: Math.round(performance.now() - start),
            workingSetMiB: Math.round(sum('workingSetKiB') / 1024),
            cpuPercent: phase === 'welcome' ? null : Number(sum('cpu').toFixed(2)), processes: processes.length });
    };
    try {
        await sample('welcome');
        await page.getByRole('button', { name: 'Open Folder' }).click();
        const trust = page.getByRole('button', { name: "No, I don't trust the authors" });
        await trust.waitFor({ timeout: 30000 });
        const opening = performance.now();
        await trust.click();
        await page.keyboard.press('Control+Shift+E');
        const file = page.getByText('entry.ts', { exact: true }).first();
        await file.waitFor({ timeout: 30000 });
        report.trustDecisionToExplorerMs = Math.round(performance.now() - opening);
        await sample('explorer');
        const editing = performance.now();
        await file.dblclick();
        await page.locator('.monaco-editor .view-lines').filter({ hasText: '42' }).first().waitFor({ timeout: 30000 });
        report.openToRenderedCodeMs = Math.round(performance.now() - editing);
        await page.locator('[data-mode-id="typescript"]').first().waitFor({ timeout: 10000 });
        assert.equal(await page.locator('[id="shell-tab-nexcode.settings"]').count(), 0);
        await sample('editor');
        await page.keyboard.press('Control+Shift+F');
        const input = page.locator('#search-input-field');
        const searching = performance.now();
        await enterWorkspaceQuery(input, marker);
        await page.locator('.result-head .file-name').filter({ hasText: /^unit-49-98\.ts$/ }).first().waitFor({ timeout: 30000 });
        report.typeToSearchResultMs = Math.round(performance.now() - searching);
        await sample('search');
        await new Promise(resolve => setTimeout(resolve, 3000));
        await sample('settled');
        await new Promise(resolve => setTimeout(resolve, 5000));
        await sample('idle5s');
        await mkdir('release-evidence/desktop', { recursive: true });
        await page.screenshot({ path: 'release-evidence/desktop/glass-workbench.png' });
        await page.keyboard.press('Control+Shift+X');
        await page.locator('#vsx-extensions-view-container').waitFor({ timeout: 15000 });
        report.complete = true;
    } finally {
        await mkdir('release-evidence/desktop', { recursive: true });
        await writeFile('release-evidence/desktop/performance.json', JSON.stringify(report, null, 2));
        console.log('NEXCODE_DESKTOP_METRICS', JSON.stringify(report));
    }
});

test('creates a project from Welcome and reopens it through Open Recent', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-projects-'));
    t.after(() => cleanupDirectory(parentDir));
    const { page } = await openWorkbench(t, parentDir);
    const filter = page.getByLabel('Filter recent projects', { exact: true });
    await page.locator('.nx-contours').waitFor();
    await mkdir('release-evidence/desktop', {recursive:true});
    assert.equal(await page.getByText(/Not a valid workspace file:.*electron-main/i).count(), 0);
    await page.screenshot({path:'release-evidence/desktop/welcome-glass.png',animations:'disabled'});
    await page.locator('.nx-launch').getByRole('button', {name: /^Activity/}).click();
    const activity = page.getByRole('dialog', {name: 'Project Pulse'});
    await activity.getByText('No tracked operations running').waitFor();
    await page.keyboard.press('Escape');
    await activity.waitFor({state: 'detached'});
    await filter.fill('nexcode-no-match-987654');
    await page.getByText('No matching projects.', { exact: true }).waitFor({ timeout: 10_000 });
    await filter.click();
    await filter.press('Escape');
    assert.equal(await filter.inputValue(), '');
    const createProject = page.getByRole('button', { name: 'Create Project' });
    await createProject.click();

    await page.getByPlaceholder('Project name').fill('NexcodeSmoke');
    await page.getByRole('button', { name: 'Create Project' }).last().click();

    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await access(path.join(parentDir, 'NexcodeSmoke'));
    await trustPrompt.click();

    await page.getByText('NexcodeSmoke - NEXCODE').waitFor({ timeout: 30_000 });
    assert.equal(await createProject.count(), 0);

    await page.getByText('File', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Close Workspace' }).click();
    const openRecent = page.getByRole('button', { name: 'Open Recent' });
    await openRecent.waitFor({ timeout: 30_000 });
    await filter.fill('NexcodeSmoke');
    const projectRow = page.locator('.nx-recent-list .nx-project').filter({hasText:'NexcodeSmoke'}).first();
    await projectRow.waitFor({timeout:10000});
    await filter.click();
    await filter.press('ArrowDown');
    assert.ok(await projectRow.evaluate(node => node === document.activeElement));
    await projectRow.press('ArrowUp');
    assert.ok(await filter.evaluate(node => node === document.activeElement));
    await openRecent.click();

    await page.getByPlaceholder('Type the name of the workspace you want to open').waitFor();
    await page.getByRole('option', { name: /NexcodeSmoke/ }).last().click();
    const recentWorkspaceTrust = page.getByRole('button', { name: "No, I don't trust the authors" });
    if (await recentWorkspaceTrust.isVisible()) {
        await recentWorkspaceTrust.click();
    }
    await page.getByText('NexcodeSmoke - NEXCODE').waitFor({ timeout: 30_000 });
});

test('does not overwrite an existing folder when creating a project', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-projects-'));
    t.after(() => cleanupDirectory(parentDir));
    const existingProject = path.join(parentDir, 'ExistingProject');
    await mkdir(existingProject);
    const markerFile = path.join(existingProject, 'keep.txt');
    await writeFile(markerFile, 'preserve this file');

    const { page } = await openWorkbench(t, parentDir);
    await page.getByRole('button', { name: 'Create Project' }).click();
    await page.getByPlaceholder('Project name').fill('ExistingProject');
    await page.getByRole('button', { name: 'Create Project' }).last().click();

    await page.getByText('A file or folder named "ExistingProject" already exists in that location.')
        .waitFor({ timeout: 30_000 });
    assert.equal(await readFile(markerFile, 'utf8'), 'preserve this file');
    await page.getByRole('button', { name: 'Create Project' }).waitFor();
});

test('persists NEXCODE appearance settings', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-settings-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.keyboard.press('Control+Shift+P');
    const commandInput = page.locator('.quick-input-widget input');
    await commandInput.waitFor({ timeout: 30_000 });
    await runPaletteCommand(page, commandInput, 'Toggle NEXCODE Settings');
    await page.getByRole('heading', { name: 'NEXCODE Settings', exact: true }).waitFor({ timeout: 30_000 });
    for (const mode of ['Dawn', 'Midnight']) {
        await page.getByRole('button', { name: 'Use NEXCODE Glass ' + mode, exact: true }).click();
        await page.waitForFunction(id => document.body.dataset.nxGlass === id, mode.toLowerCase());
        await page.screenshot({path:'release-evidence/desktop/theme-' + mode + '.png', animations:'disabled'});
    }
    const looks = page.getByRole('group', {name:'Glass presets'});
    const motion = page.getByLabel('Interface motion', {exact:true});
    await motion.selectOption('reduced');
    for (const [name, material] of [['Graphite','solid'], ['Iris','frosted'], ['Lagoon','clear']]) {
        const preset = looks.getByRole('button', {name:'Apply ' + name + ' look'});
        await preset.click();
        assert.equal(await preset.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.getByLabel('Glass material', {exact:true}).inputValue(), material);
        assert.equal(await motion.inputValue(), 'reduced');
        await looks.evaluate(el => el.scrollIntoView({block:'center'}));
        await page.screenshot({path:'release-evidence/desktop/look-' + name + '.png', animations:'disabled'});
    }
    await page.getByRole('button', {name:'Save my look', exact:true}).click();
    await looks.getByRole('button', {name:'Apply Graphite look'}).click();
    assert.equal(await page.getByLabel('Glass material', {exact:true}).inputValue(), 'solid');
    await page.getByRole('button', {name:'Apply my look', exact:true}).click();
    assert.equal(await page.getByLabel('Glass material', {exact:true}).inputValue(), 'clear');
    assert.equal(await motion.inputValue(), 'reduced');
    await page.screenshot({path:'release-evidence/desktop/personal-glass.png', animations:'disabled'});
    await page.getByLabel('Editor tabs', {exact:true}).selectOption('line');
    assert.equal(await looks.locator('[aria-pressed=true]').count(), 0);
    await page.getByLabel('Glass highlights', {exact:true}).selectOption('bright');
    await page.getByLabel('Interface motion', {exact:true}).selectOption('smooth');
    await page.locator('body[data-nx-tabs="line"][data-nx-reflection="bright"][data-nx-motion="smooth"]').waitFor();
    await page.getByLabel('Glass depth', {exact:true}).selectOption('quiet');
    await page.locator('body[data-nx-depth="quiet"]').waitFor();
    await page.getByLabel('Glass depth', {exact:true}).selectOption('deep');
    await page.locator('body[data-nx-depth="deep"]').waitFor();
    await page.getByLabel('Glass lighting', { exact: true }).selectOption('tide');
    await page.getByLabel('Control shape', { exact: true }).selectOption('round');
    await page.locator('body[data-nx-lighting="tide"][data-nx-shape="round"]').waitFor();
    await page.screenshot({path:'release-evidence/desktop/tide.png'});
    await page.getByLabel('Glass accent', { exact: true }).selectOption('mint');
    await page.getByLabel('Glass material', { exact: true }).selectOption('solid');
    await page.getByLabel('Interface motion', { exact: true }).selectOption('reduced');
    await page.locator('body[data-nx-accent="mint"][data-nx-material="solid"][data-nx-motion="reduced"]').waitFor();
    await page.getByLabel('Agent typeface', { exact: true }).selectOption('mono');
    await page.getByLabel('Agent text size', { exact: true }).selectOption('16');
    await page.locator('body[data-nx-agent-face="mono"][data-nx-agent-size="16"]').waitFor();
    await page.getByLabel('Terminal cursor shape', { exact: true }).selectOption('underline');
    await page.getByText('Terminal cursor shape saved.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Reset Terminal cursor shape', exact: true }).click();
    await page.getByText('Terminal cursor shape reset.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Reset glass controls' }).click();
    assert.equal(await page.getByLabel('Glass depth', {exact:true}).inputValue(), 'prism');
    assert.equal(await page.getByLabel('Glass accent', { exact: true }).inputValue(), 'blue');
    await mkdir('release-evidence/desktop', { recursive: true });
    await page.screenshot({ path: 'release-evidence/desktop/glass-settings.png' });
    await page.keyboard.press('Control+Shift+P');
    await runPaletteCommand(page, commandInput, 'Discover Extensions');
    const catalog = page.locator('dialog.nx-discovery');
    await catalog.getByLabel('Filter extensions').fill('rust-analyzer');
    assert.equal(await catalog.locator('.nx-discovery-result:visible').count(), 1);
    await catalog.getByLabel('Extension category').selectOption('Data');
    assert.equal(await catalog.locator('.nx-discovery-result:visible').count(), 0);
    await catalog.getByLabel('Filter extensions').fill('');
    assert.ok(await catalog.locator('.nx-discovery-result:visible').count() > 0);
    await page.screenshot({ path: 'release-evidence/desktop/extension-discovery.png' });
    const source = catalog.getByLabel('Extension source');
    await source.selectOption('local');
    assert.equal(await catalog.getByLabel('Extension category').isVisible(), false);
    assert.equal(await catalog.getByRole('button', {name:/Search registry/}).count(), 0);
    await page.screenshot({path:'release-evidence/desktop/extensions-local.png'});
    await catalog.getByLabel('Filter extensions').fill('no-such-nx-package-998');
    await catalog.getByText(/No matching extensions/).waitFor({timeout:5000});
    await catalog.getByRole('button', {name:'Clear filters'}).click();
    assert.equal(await catalog.getByLabel('Filter extensions').inputValue(), '');
    await source.selectOption('topics');
    assert.equal(await catalog.getByLabel('Extension category').inputValue(), '');
    await catalog.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Customize workspace toolbar' }).click();
    const toolbar = page.getByRole('dialog', { name: 'Workspace toolbar' });
    await toolbar.getByLabel('Toolbar density').selectOption('compact');
    await toolbar.getByLabel('Show Git shortcut').uncheck();
    assert.equal(await page.locator('#nexcode-workspace-bar').getAttribute('data-density'), 'compact');
    assert.equal(await page.locator('[aria-label="Open Git studio"]').isVisible(), false);
    await page.screenshot({ path: 'release-evidence/desktop/toolbar.png' });
    await toolbar.getByRole('button', { name: 'Reset toolbar' }).click();
    await toolbar.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Open Git studio' }).waitFor();
    await page.getByRole('button', {name:'Workspace tools', exact:true}).click();
    const launcher = page.locator('dialog.nx-studios');
    assert.equal(await launcher.locator('section button').count(), 14);
    await page.screenshot({path:'release-evidence/desktop/workspace-tools.png'});
    const findTool = launcher.getByLabel('Find a tool');
    await findTool.fill('local preview');
    assert.equal(await launcher.locator('section button').count(), 1);
    await findTool.press('ArrowDown');
    assert.equal(await launcher.locator('button:focus').getAttribute('aria-label'), 'Design');
    await page.keyboard.press('ArrowUp');
    await findTool.fill('fonts');
    await launcher.getByRole('button', {name:'Appearance'}).click();
    await launcher.waitFor({state:'detached'});
    await page.getByLabel('Filter editor controls').fill('cursorBlinking');
    await page.getByLabel('Cursor blinking', { exact: true }).selectOption('solid');
    await page.getByText('Cursor blinking saved.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Reset Cursor blinking' }).click();
    await page.getByText('Cursor blinking reset.', { exact: true }).waitFor();
    await page.getByLabel('Filter editor controls').fill('');
    await page.getByRole('button', { name: 'Use NEXCODE Pearl', exact: true }).click();
    await page.waitForFunction(() => {
        const raw = getComputedStyle(document.body).getPropertyValue('--theia-editor-background').trim().toLowerCase();
        return document.body.classList.contains('nexcode-native-style') && ['#f9fafc', 'rgb(249, 250, 252)'].includes(raw);
    });
    await page.getByRole('button', { name: 'Use NEXCODE Slate', exact: true }).click();
    await page.waitForFunction(() => ['#1d2027', 'rgb(29, 32, 39)'].includes(
        getComputedStyle(document.body).getPropertyValue('--theia-editor-background').trim().toLowerCase()));
    await page.getByRole('button', { name: 'Search commands', exact: true }).click();
    await commandInput.waitFor({ timeout: 10_000 });
    await commandInput.press('Escape');
    await page.getByLabel('Theme', { exact: true }).selectOption('theia-light');
    await page.getByLabel('Editor font size', { exact: true }).fill('16');
    await page.getByLabel('Editor font size', { exact: true }).press('Enter');
    await page.getByLabel('Editor font family', { exact: true }).fill('JetBrains Mono');
    await page.getByLabel('Editor font family', { exact: true }).press('Enter');
    await page.getByText('Keyboard shortcuts', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Workbench preset', { exact: true }).selectOption('Large project');
    await page.getByRole('button', { name: 'Load preset', exact: true }).click();
    assert.equal(await page.getByLabel('Profile Minimap', { exact: true }).isChecked(), false);
    assert.equal(await page.getByLabel('Profile Cursor blinking', { exact: true }).inputValue(), 'solid');
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Apply profile', exact: true }).click();
    await page.getByText('Applied profile: Large project. Workspace overrides may take precedence.', { exact: true }).waitFor();
    await page.getByLabel('Workbench preset', { exact: true }).selectOption('Focus');
    await page.getByRole('button', { name: 'Load preset', exact: true }).click();
    assert.equal(await page.getByLabel('Profile Font size', { exact: true }).inputValue(), '16');
    assert.equal(await page.getByLabel('Profile Minimap', { exact: true }).isChecked(), false);
    page.on('dialog', dialog => { void dialog.accept(); });
    await page.getByRole('button', { name: 'Apply profile', exact: true }).click();
    await page.getByText('Applied profile: Focus. Workspace overrides may take precedence.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Capture current settings', exact: true }).click();
    const captured = JSON.parse(await page.getByLabel('Workbench profile JSON', { exact: true }).inputValue());
    assert.equal(captured.preferences['editor.minimap.enabled'], false);
    assert.equal(captured.preferences['editor.wordWrap'], 'on');
    await page.getByLabel('New profile name').fill('Review setup');
    await page.getByRole('button', { name: 'Save draft locally' }).click();
    assert.equal(await page.getByLabel('Saved profiles', { exact: true }).inputValue(), 'Review setup');
    await page.getByRole('button', { name: 'Load saved draft' }).click();
    assert.equal(JSON.parse(await page.getByLabel('Workbench profile JSON').inputValue()).name, 'Review setup');
    await page.getByRole('button', { name: 'Delete saved profile' }).click();
    assert.ok(await page.getByLabel('Saved profiles', { exact: true }).isDisabled());
    await page.getByText('Sync profile over HTTPS', { exact: true }).click();
    await page.getByLabel('Profile storage URL').fill('http://example.invalid/profile.json');
    await page.getByLabel('Profile bearer token').fill('dummy');
    await page.getByRole('button', { name: 'Download draft', exact: true }).click();
    await page.getByText(/Use an HTTPS .json URL/).waitFor({ timeout: 5000 });
    assert.equal(await page.getByLabel('Profile bearer token').inputValue(), '');
});

test('opens a selected folder from Welcome without trusting its contents', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-open-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);

    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText(`${path.basename(workspaceDir)} - NEXCODE`).waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('button', { name: 'Open Folder' }).count(), 0);
});

test('shows and updates action permissions', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-permissions-'));
    t.after(() => cleanupDirectory(workspaceDir));
    await writeFile(path.join(workspaceDir, 'local-config.txt'), 'api_key = NEXCODE_TEST_SECRET_VALUE_123456\n');
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Permissions', exact: true }).click();
    await page.getByText('Permission Dashboard', { exact: true }).waitFor({ timeout: 30_000 });

    await page.getByLabel('Network access', { exact: true }).selectOption('deny');
    await page.getByLabel('File deletion', { exact: true }).selectOption('ask');
    const shellMode = page.getByLabel('Shell commands', {exact:true});
    page.once('dialog', dialog => void dialog.dismiss());
    await shellMode.selectOption('allow');
    assert.equal(await shellMode.inputValue(), 'ask');
    page.once('dialog', dialog => void dialog.accept());
    await shellMode.selectOption('allow');

    await page.getByLabel('Network access', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.getByLabel('Network access', { exact: true }).inputValue(), 'deny');
    assert.equal(await page.getByLabel('File deletion', { exact: true }).inputValue(), 'ask');
    assert.equal(await page.getByLabel('Shell commands', { exact: true }).inputValue(), 'allow');
    const policy = page.locator('.nexcode-permissions-content');
    await policy.getByRole('button', {name:'Change Allow to Ask'}).click();
    assert.equal(await shellMode.inputValue(), 'ask');
    assert.equal(await policy.getByLabel('Network access').inputValue(), 'deny');
    await policy.getByRole('button', {name:'Deny all'}).click();
    assert.deepEqual(await policy.locator('select').evaluateAll(nodes => nodes.map(n => n.value)), Array(8).fill('deny'));
    await page.screenshot({path:'release-evidence/desktop/workspace-permissions.png'});
    await policy.getByLabel('Workspace reads').selectOption('ask');

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Security', exact: true }).click();
    await page.getByText('Security Studio', { exact: true }).waitFor({ timeout: 30_000 });
    page.once('dialog', dialog => void dialog.dismiss());
    await page.getByRole('button', { name: 'Scan Workspace Secrets', exact: true }).click();
    await page.getByText('Scan cancelled.', {exact:true}).waitFor({timeout:6000});
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Scan Workspace Secrets', exact: true }).click();
    await page.getByText('Scan complete. 1 likely secret pattern found.', { exact: true }).waitFor({ timeout: 30_000 });
    const securityContent = await page.locator('.nexcode-security-content').innerText();
    assert.match(securityContent, /local-config\.txt:1 — api-key/);
    assert.doesNotMatch(securityContent, /NEXCODE_TEST_SECRET_VALUE_123456/);
    await page.getByRole('button', { name: 'Refresh audit history', exact: true }).click();
    await page.getByLabel('Recent security events').getByText(/secret-scan: succeeded/).first().waitFor({ timeout: 30_000 });
    assert.doesNotMatch(await page.getByLabel('Recent security events').innerText(), /NEXCODE_TEST_SECRET_VALUE_123456|local-config/);
});

test('loads a bounded loopback Design preview', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-design-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const server = createServer((_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end('<html><body><button>NEXCODE PREVIEW BUTTON</button><script>const trigger=document.querySelector("button");trigger.onclick=()=>{trigger.textContent="Selection sent";parent.postMessage({type:"nexcode:component-selected",tag:"button",label:"Preview button",sourceHint:"src/App.tsx"},"*")}</script></body></html>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page, app } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Design', exact: true }).click();
    await page.getByText('Design Studio', { exact: true }).waitFor({ timeout: 30_000 });
    await page.locator('.nx-preview-empty').waitFor();
    assert.equal(await page.locator('.nexcode-design-frame').isVisible(), false);
    await page.screenshot({path:'release-evidence/desktop/design-start.png'});
    await page.getByLabel('Preview URL', { exact: true }).fill(`http://127.0.0.1:${address.port}`);
    await page.getByRole('button', { name: 'Load Preview', exact: true }).click();
    await page.getByText(/Preview requested: http:\/\/127\.0\.0\.1:/).waitFor({ timeout: 30_000 });
    await page.locator('.nexcode-design-frame').waitFor({ timeout: 30_000 });
    const previewFrame = page.frameLocator('.nexcode-design-frame');
    const target = previewFrame.getByRole('button', {name:'NEXCODE PREVIEW BUTTON'});
    await target.waitFor({state:'visible', timeout:15000});
    await page.screenshot({path:'release-evidence/desktop/design-ready.png'});
    // Resolve each rectangle in its own viewport to avoid nested scroll offsets.
    const host = page.locator('.nexcode-design-frame');
    await host.evaluate(el => el.scrollIntoView({block:'nearest',behavior:'instant'}));
    const outer = await host.evaluate(el => {
        const box = el.getBoundingClientRect();
        return {x:box.left + el.clientLeft, y:box.top + el.clientTop};
    });
    const inner = await target.evaluate(el => {
        const box = el.getBoundingClientRect();
        return {x:box.left + box.width/2, y:box.top + box.height/2};
    });
    const x = outer.x + inner.x, y = outer.y + inner.y;
    assert.ok(await host.evaluate((el, p) => document.elementFromPoint(p.x,p.y) === el, {x,y}));
    await page.mouse.move(x, y);
    await page.screenshot({path:'release-evidence/desktop/design-hover.png'});
    await page.mouse.click(x,y,{delay:100});
    await previewFrame.getByRole('button', {name:'Selection sent'}).waitFor({timeout:5000});
    await page.getByText(/button: Preview button.*src\/App.tsx/).waitFor({ timeout: 30_000 });
    await page.screenshot({path:'release-evidence/desktop/design-live.png'});
    await page.getByRole('button', {name:'Stop preview'}).click();
    await page.locator('.nx-preview-empty').waitFor();
    assert.equal(await page.locator('.nexcode-design-frame').isVisible(), false);
});

test('sends an API request and inspects the response', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-api-'));
    t.after(() => cleanupDirectory(workspaceDir));

    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Content-Type', 'application/json');
        if (request.url === '/slow') {
            const timer = setTimeout(() => response.end('{"delayed":true}'), 10_000);
            response.on('close', () => clearTimeout(timer));
            return;
        }
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        let body = '';
        request.on('data', chunk => {
            body += chunk;
        });
        request.on('end', () => {
            response.statusCode = 201;
            response.statusMessage = 'Created';
            response.end(JSON.stringify({ received: body }));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.keyboard.press('Control+Shift+P');
    const commandInput = page.locator('.quick-input-widget input');
    await commandInput.waitFor({ timeout: 30_000 });
    await runPaletteCommand(page, commandInput, 'Toggle API');
    await page.locator('[id="shell-tab-nexcode.api"]').waitFor({ timeout: 30_000 });
    await page.getByText('API Request', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('HTTP method').selectOption('POST');
    await page.getByLabel('Request URL').fill(`http://127.0.0.1:${address.port}/api`);
    await page.getByLabel('Request headers JSON').fill('{"Content-Type":"application/json"}');
    await page.getByLabel('Request body').fill('{"name":"NEXCODE"}');
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    await page.getByText('201 Created', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByText('{"received":"{\\"name\\":\\"NEXCODE\\"}"}', { exact: true })
        .waitFor({ timeout: 30_000 });
    await page.getByLabel('Request URL').fill(`http://127.0.0.1:${address.port}/slow`);
    assert.equal(await page.locator('.nexcode-api-response-body').textContent(), '');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('Sending request...', { exact: true }).waitFor();
    await page.getByLabel('Request URL').fill(`http://127.0.0.1:${address.port}/second`);
    await page.getByLabel('Request body').fill('second');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('{"received":"second"}', { exact: true }).waitFor();
    await page.getByLabel('Request URL').fill(`http://127.0.0.1:${address.port}/slow`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('Sending request...', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByText('Request cancelled.', { exact: true }).waitFor({ timeout: 30_000 });
});

test('saves workspace-scoped API endpoint templates without request secrets', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-api-collection-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.keyboard.press('Control+Shift+P');
    const commandInput = page.locator('.quick-input-widget input');
    await commandInput.waitFor({ timeout: 30_000 });
    await runPaletteCommand(page, commandInput, 'Toggle API');
    await page.locator('[id="shell-tab-nexcode.api"]').waitFor({ timeout: 30_000 });
    await page.getByText('API Request', { exact: true }).waitFor({ timeout: 30_000 });

    await page.getByLabel('HTTP method', { exact: true }).selectOption('POST');
    await page.getByLabel('Request URL', { exact: true }).fill('http://127.0.0.1:3100/users?access_token=SENSITIVE_TOKEN');
    await page.getByLabel('Request headers JSON', { exact: true }).fill('{"Authorization":"Bearer SENSITIVE_TOKEN"}');
    await page.getByLabel('Request body', { exact: true }).fill('{"password":"SENSITIVE_BODY"}');
    await page.getByLabel('Saved request name', { exact: true }).fill('Create user');
    await page.getByRole('button', { name: 'Save Request', exact: true }).click();
    await page.getByText('Saved method and URL path. Query, headers, and body were not saved.', { exact: true })
        .waitFor({ timeout: 30_000 });

    const storedEntries = await page.evaluate(() => Object.entries(window.localStorage)
        .filter(([key]) => key.startsWith('nexcode.api.requests.v1:')));
    assert.equal(storedEntries.length, 1);
    const [storageKey, storedValue] = storedEntries[0];
    assert.match(storageKey, /nexcode\.api\.requests\.v1:/);
    assert.deepEqual(JSON.parse(storedValue), [{
        name: 'Create user',
        method: 'POST',
        url: 'http://127.0.0.1:3100/users'
    }]);
    assert.doesNotMatch(storedValue, /SENSITIVE_TOKEN|SENSITIVE_BODY|Authorization/);

    await page.getByRole('button', { name: 'Refresh Saved Requests', exact: true }).click();
    await page.getByText('Loaded 1 saved requests.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Saved API requests', { exact: true }).selectOption('Create user');
    await page.getByRole('button', { name: 'Load Request', exact: true }).click();
    assert.equal(await page.getByLabel('HTTP method', { exact: true }).inputValue(), 'POST');
    assert.equal(await page.getByLabel('Request URL', { exact: true }).inputValue(), 'http://127.0.0.1:3100/users');
    assert.equal(await page.getByLabel('Request headers JSON', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('Request body', { exact: true }).inputValue(), '');

    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Delete Request', exact: true }).click();
    await page.getByText('Deleted "Create user".', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.evaluate(key => window.localStorage.getItem(key), storageKey), '[]');
});

test('executes a read-only query in Database Studio', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-database-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Database', exact: true }).click();
    await page.getByText('SQLite Database Studio', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('SQL query', { exact: true }).fill("SELECT 'NEXCODE_SQLITE_OK' AS result;");
    await page.getByRole('button', { name: 'Run Query', exact: true }).click();

    await page.getByText('1 row returned', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('cell', { name: 'NEXCODE_SQLITE_OK', exact: true }).waitFor();
});

test('discovers Ollama, OpenAI-compatible, Gemini, and Anthropic models', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-models-'));
    t.after(() => cleanupDirectory(workspaceDir));

    let discoveryAuthorization;
    let discoveryGeminiKey;
    let discoveryAnthropicKey;
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Goog-Api-Key, X-Api-Key, Anthropic-Version');
        response.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        response.setHeader('Content-Type', 'application/json');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        if (request.url === '/api/tags') {
            response.end(JSON.stringify({
                models: [
                    { name: 'qwen2.5-coder:7b', size: 4_500_000_000 },
                    { name: 'nomic-embed-text', size: 274_000_000 }
                ]
            }));
            return;
        }
        if (request.url === '/v1/models') {
            if (request.headers['x-api-key']) {
                discoveryAnthropicKey = request.headers['x-api-key'];
                response.end(JSON.stringify({ data: [{ id: 'claude-test' }, { id: 'claude-fast-test' }] }));
            } else {
                discoveryAuthorization = request.headers.authorization;
                response.end(JSON.stringify({ data: [{ id: 'gpt-test' }, { id: 'vision-test' }] }));
            }
            return;
        }
        if (request.url === '/v1beta/models') {
            discoveryGeminiKey = request.headers['x-goog-api-key'];
            response.end(JSON.stringify({
                models: [
                    { name: 'models/gemini-test', supportedGenerationMethods: ['generateContent', 'streamGenerateContent'] },
                    { name: 'models/embed-test', supportedGenerationMethods: ['embedContent'] }
                ]
            }));
            return;
        }
        if (request.url === '/slow/models') {
            const timeout = setTimeout(() => response.end(JSON.stringify({ data: [{ id: 'late-model' }] })), 10_000);
            response.on('close', () => clearTimeout(timeout));
            return;
        }
        response.statusCode = 404;
        response.end('{}');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Models', exact: true }).click();

    await page.getByRole('heading', { name: 'AI Model Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Model endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}`);
    await page.getByRole('button', { name: 'Discover Models', exact: true }).last().click();
    await page.getByText('Connected • 2 local models available', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Available models').selectOption('qwen2.5-coder:7b');
    await page.getByLabel('Model provider', { exact: true }).selectOption('openai-compatible');
    await page.getByLabel('Model endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1`);
    await page.getByLabel('Model API key', { exact: true }).fill('NEXCODE_MODEL_DISCOVERY_KEY');
    await page.getByRole('button', { name: 'Discover Models', exact: true }).click();
    await page.getByText('Connected • 2 models available', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Available models', { exact: true }).selectOption('gpt-test');
    assert.equal(discoveryAuthorization, 'Bearer NEXCODE_MODEL_DISCOVERY_KEY');
    assert.equal(await page.getByLabel('Model API key', { exact: true }).getAttribute('type'), 'password');
    await page.getByRole('button', { name: 'Use Selected Model in Agent', exact: true }).click();
    const modelStatus = page.locator('.nexcode-model-status').last();
    const modelStatusElement = await modelStatus.elementHandle();
    assert.ok(modelStatusElement);
    await page.waitForFunction(element => /^(Saved |Could not save model selection:)/.test(element.textContent ?? ''), modelStatusElement);
    assert.equal(await modelStatus.innerText(),
        "Saved openai-compatible model \"gpt-test\" and its API key through Theia's credential service. OS-vault persistence depends on system credential-provider availability.");
    const savedSelection = await savedModel(page);
    assert.deepEqual(JSON.parse(savedSelection), {
        provider: 'openai-compatible',
        endpoint: `http://127.0.0.1:${address.port}/v1`,
        model: 'gpt-test'
    });
    const storedValues = await page.evaluate(() => Array.from({ length: window.localStorage.length }, (_, index) => {
        const key = window.localStorage.key(index);
        return key ? window.localStorage.getItem(key) : '';
    }).join('\n'));
    assert.doesNotMatch(storedValues, /NEXCODE_MODEL_DISCOVERY_KEY/);

    const modelPanel = page.locator('.nexcode-model-widget:visible').last();
    await modelPanel.getByLabel('Model endpoint', { exact: true }).fill('http://localhost:12345');
    assert.equal(await modelPanel.getByLabel('Model API key', { exact: true }).inputValue(), '');
    assert.equal(await modelPanel.getByLabel('Available models').locator('option').count(), 0);
    assert.ok(await modelPanel.getByRole('button', { name: 'Use Selected Model in Agent' }).isDisabled());
    await modelPanel.getByLabel('Model provider', { exact: true }).selectOption('gemini');
    await modelPanel.getByLabel('Model endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1beta`);
    await modelPanel.getByLabel('Model API key', { exact: true }).fill('NEXCODE_GEMINI_DISCOVERY_KEY');
    await modelPanel.getByRole('button', { name: 'Discover Models', exact: true }).click();
    await page.getByText('Connected • 1 models available', { exact: true }).waitFor({ timeout: 30_000 });
    await modelPanel.getByLabel('Available models', { exact: true }).selectOption('gemini-test');
    assert.equal(discoveryGeminiKey, 'NEXCODE_GEMINI_DISCOVERY_KEY');
    await modelPanel.getByRole('button', { name: 'Use Selected Model in Agent', exact: true }).click();
    await page.getByText("Saved gemini model \"gemini-test\" and its API key through Theia's credential service. OS-vault persistence depends on system credential-provider availability.", { exact: true })
        .waitFor({ timeout: 30_000 });
    const geminiProfile = await savedModel(page);
    assert.deepEqual(JSON.parse(geminiProfile), {
        provider: 'gemini',
        endpoint: `http://127.0.0.1:${address.port}/v1beta`,
        model: 'gemini-test'
    });
    assert.doesNotMatch(geminiProfile, /NEXCODE_GEMINI_DISCOVERY_KEY/);

    await modelPanel.getByLabel('Model provider', { exact: true }).selectOption('anthropic');
    await modelPanel.getByLabel('Model endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1`);
    await modelPanel.getByLabel('Model API key', { exact: true }).fill('NEXCODE_ANTHROPIC_DISCOVERY_KEY');
    await modelPanel.getByRole('button', { name: 'Discover Models', exact: true }).click();
    await page.getByText('Connected • 2 models available', { exact: true }).waitFor({ timeout: 30_000 });
    await modelPanel.getByLabel('Available models', { exact: true }).selectOption('claude-test');
    assert.equal(discoveryAnthropicKey, 'NEXCODE_ANTHROPIC_DISCOVERY_KEY');
    await modelPanel.getByRole('button', { name: 'Use Selected Model in Agent', exact: true }).click();
    await page.getByText("Saved anthropic model \"claude-test\" and its API key through Theia's credential service. OS-vault persistence depends on system credential-provider availability.", { exact: true })
        .waitFor({ timeout: 30_000 });
    const anthropicProfile = await savedModel(page);
    assert.deepEqual(JSON.parse(anthropicProfile), {
        provider: 'anthropic',
        endpoint: `http://127.0.0.1:${address.port}/v1`,
        model: 'claude-test'
    });
    assert.doesNotMatch(anthropicProfile, /NEXCODE_ANTHROPIC_DISCOVERY_KEY/);

    await modelPanel.getByLabel('Model provider', { exact: true }).selectOption('openai-compatible');
    await modelPanel.getByLabel('Model endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/slow`);
    await modelPanel.getByLabel('Model API key', { exact: true }).fill('NEXCODE_SLOW_DISCOVERY_KEY');
    await modelPanel.getByRole('button', { name: 'Discover Models', exact: true }).click();
    await modelPanel.getByRole('button', { name: 'Cancel Discovery', exact: true }).click();
    await modelPanel.getByText('Model discovery cancelled.', { exact: true }).waitFor({ timeout: 10_000 });
    assert.equal(await modelPanel.getByLabel('Available models', { exact: true }).isDisabled(), true);
    assert.equal(await modelPanel.getByLabel('Available models', { exact: true }).locator('option').count(), 0);

    await modelPanel.getByRole('button', { name: 'Discover Models', exact: true }).click();
    await modelPanel.getByLabel('Model provider', { exact: true }).selectOption('gemini');
    await modelPanel.getByText('Model discovery cancelled.', { exact: true }).waitFor({ timeout: 10_000 });
    assert.equal(await modelPanel.getByLabel('Available models', { exact: true }).isDisabled(), true);
    assert.equal(await modelPanel.getByLabel('Available models', { exact: true }).locator('option').count(), 0);

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    const agentPanel = page.locator('.nexcode-agent-widget:visible').last();
    assert.equal(await agentPanel.getByLabel('Agent model', { exact: true }).inputValue(), 'claude-test');
    await agentPanel.getByRole('button', { name: 'Load Model Studio Selection', exact: true }).click();
    await page.getByText('Loaded saved Anthropic Claude model and OS-backed API key.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(await agentPanel.getByLabel('Agent AI provider', { exact: true }).inputValue(), 'anthropic');
    assert.equal(await agentPanel.getByLabel('Agent endpoint', { exact: true }).inputValue(), `http://127.0.0.1:${address.port}/v1`);
    assert.equal(await agentPanel.getByLabel('Agent model', { exact: true }).inputValue(), 'claude-test');
    assert.equal(await agentPanel.getByLabel('Agent API key', { exact: true }).inputValue(), 'NEXCODE_ANTHROPIC_DISCOVERY_KEY');
});

test('generates and approves an agent plan before test execution', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-'));
    t.after(() => cleanupDirectory(parentDir));
    const workspaceDir = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspaceDir, { recursive: true });
    assert.equal((await new TestExecutionServiceImpl().runDeclaredTests(workspaceDir)).exitCode, 0);
    await writeFile(path.join(workspaceDir, 'src/agent-note.txt'), 'Original agent note\n');
    const initialEvidence = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'));
    const manifestPath = path.join(workspaceDir, '.nexcode', 'requirements.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.requirements.push({
        id: 'REQ-CANCEL-DESKTOP',
        statement: 'The desktop can cancel an active test run.',
        acceptanceCriteria: ['Cancellation archives prior evidence and leaves no current result.'],
        sourceFiles: [],
        tests: ['test/long-running.test.js#waits']
    });
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    await writeFile(path.join(workspaceDir, 'test/long-running.test.js'), [
        "import test from 'node:test';",
        "test('waits', async () => new Promise(resolve => setTimeout(resolve, 30000)));"
    ].join('\n'));

    const systemPrompts = [];
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Content-Type', 'application/json');
        if (request.url === '/api/chat') {
            let body = '';
            request.on('data', chunk => {
                body += chunk;
            });
            request.on('end', () => {
                const payload = JSON.parse(body);
                systemPrompts.push(payload.messages?.[0]?.content ?? '');
                const isFileEdit = payload.messages?.[0]?.content.includes('exactly this shape');
                if (isFileEdit) {
                    response.end(JSON.stringify({
                        message: {
                            content: JSON.stringify({
                                edits: [
                                    { path: 'src/agent-note.txt', content: 'Approved agent change\n' },
                                    { path: 'src/agent-note-extra.txt', content: 'Second approved change\n' }
                                ]
                            })
                        }
                    }));
                    return;
                }
                response.setHeader('Content-Type', 'application/x-ndjson');
                for (const content of [
                    '1. Inspect attendance source and tests.\n',
                    '2. Make no file changes.\n',
                    '3. Run declared test files.\n',
                    '4. Report actual exit status.'
                ]) {
                    response.write(`${JSON.stringify({ message: { content } })}\n`);
                }
                response.end(`${JSON.stringify({ done: true })}\n`);
            });
            return;
        }
        response.statusCode = 404;
        response.end('{}');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await mkdir('release-evidence/desktop', { recursive: true });
    await page.screenshot({ path: 'release-evidence/desktop/agent-studio.png' });
    await page.getByRole('button', {name:'Preview in Windows Sandbox', exact:true}).click();
    await page.getByText('Generate a single standalone JavaScript proposal first.', {exact:true}).waitFor();
    const memory = page.locator('.nx-memory');
    await memory.locator('summary').click();
    const notes = memory.getByLabel('Project notes', { exact: true });
    const pass = memory.getByLabel('Memory passphrase', { exact: true });
    await notes.fill('Use the attendance fixture for regression tests.');
    await pass.fill('desktop fixture password');
    await memory.getByText('Save memory', { exact: true }).click();
    await memory.getByText('Project memory saved.', { exact: true }).waitFor();
    await notes.fill('Do not overwrite the saved note.');
    await pass.fill('incorrect test password');
    await memory.getByText('Save memory', { exact: true }).click();
    await memory.getByText(/Memory operation failed/).waitFor();
    assert.equal(await notes.inputValue(), 'Do not overwrite the saved note.');
    page.once('dialog', dialog => void dialog.dismiss());
    await memory.getByText('Lock memory', { exact: true }).click();
    await memory.getByText(/Unsaved notes kept/).waitFor();
    assert.equal(await notes.inputValue(), 'Do not overwrite the saved note.');
    page.once('dialog', dialog => void dialog.accept());
    await memory.getByText('Lock memory', { exact: true }).click();
    assert.equal(await notes.inputValue(), '');
    await pass.fill('desktop fixture password');
    await memory.getByText('Load memory', { exact: true }).click();
    await memory.getByText('Project memory loaded.', { exact: true }).waitFor();
    assert.equal(await notes.inputValue(), 'Use the attendance fixture for regression tests.');
    assert.ok(!(await page.getByLabel('Agent task', {exact:true}).inputValue()).includes('regression tests'));
    await page.screenshot({path:'release-evidence/desktop/memory.png'});
    await memory.locator('summary').click();
    await page.getByLabel('Agent role', { exact: true }).selectOption('testing');
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    assert.equal(await page.getByLabel('Agent model', { exact: true }).inputValue(), '');
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Verify the attendance fixture without changing source files.');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText(/Make no file changes/).waitFor({ timeout: 30_000 });

    await page.getByRole('button', { name: 'Approve Plan', exact: true }).click();
    await page.getByText('Plan approved. Declared tests require explicit execution.', { exact: true })
        .waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await page.getByText('Preview ready for 2 file changes. Nothing has been applied.', { exact: true })
        .waitFor({ timeout: 30_000 });
    const changePreview = await page.locator('.nexcode-agent-change-preview').textContent();
    assert.match(changePreview, /Original agent note/);
    assert.match(changePreview, /Approved agent change/);
    assert.match(changePreview, /Second approved change/);
    assert.equal(systemPrompts.length, 2);
    assert.ok(systemPrompts.every(prompt => prompt.includes('Role focus: Testing.')));
    page.on('dialog', dialog => {
        void dialog.accept();
    });
    await page.getByRole('button', { name: 'Apply Approved Changes', exact: true }).click();
    const outcome = page.locator('.nexcode-agent-status').filter({
        hasText: /Approved file changes applied|Could not apply file change|application cancelled|Blocked:|Generate and review/
    });
    await outcome.waitFor({ timeout: 30_000 });
    assert.match(await outcome.innerText(), /^Approved file changes applied\. Undo is available for up to 10 minutes\. Checkpoint created:/);
    assert.equal(await readFile(path.join(workspaceDir, 'src/agent-note.txt'), 'utf8'), 'Approved agent change\n');
    assert.equal(await readFile(path.join(workspaceDir, 'src/agent-note-extra.txt'), 'utf8'), 'Second approved change\n');

    const runButton = page.getByRole('button', { name: 'Run Declared Tests', exact: true });
    await runButton.waitFor({ state: 'visible', timeout: 30_000 });
    assert.equal(await runButton.isEnabled(), true);
    await runButton.click();
    const cancelTestsButton = page.getByRole('button', { name: 'Cancel Tests', exact: true });
    await cancelTestsButton.click();
    await page.getByText('Declared test run cancelled. Prior current evidence was archived.', { exact: true })
        .waitFor({ timeout: 30_000 });
    await assert.rejects(readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'), { code: 'ENOENT' });
    const historyPath = path.join(workspaceDir, '.nexcode', 'evidence-history');
    const archived = await Promise.all((await readdir(historyPath)).map(async name => JSON.parse(await readFile(path.join(historyPath,name), 'utf8'))));
    assert.ok(archived.some(entry => entry.finishedAt === initialEvidence.finishedAt));
    let report;

    manifest.requirements = manifest.requirements.filter(requirement => requirement.id !== 'REQ-CANCEL-DESKTOP');
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    await rm(path.join(workspaceDir, 'test/long-running.test.js'));
    await runButton.click();
    await page.getByText(/Declared tests finished: 4 passed, 0 failed/).waitFor({ timeout: 30_000 });
    report = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'));
    assert.equal(report.exitCode, 0);
    assert.deepEqual(report.tests.map(result => result.outcome), ['passed', 'passed', 'passed', 'passed']);
    assert.notEqual(report.finishedAt, initialEvidence.finishedAt);

    await page.getByRole('button', { name: 'Undo Last Agent Change', exact: true }).click();
    await page.getByText('Approved Agent undo completed.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await readFile(path.join(workspaceDir, 'src/agent-note.txt'), 'utf8'), 'Original agent note\n');
    await assert.rejects(readFile(path.join(workspaceDir, 'src/agent-note-extra.txt')), { code: 'ENOENT' });
});

test('times out stalled Agent Studio requests and discards partial or applicable output', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-timeout-'));
    t.after(() => cleanupDirectory(workspaceDir));
    await cp(path.resolve('tests/fixtures/attendance'), workspaceDir, { recursive: true });
    assert.equal((await new TestExecutionServiceImpl().runDeclaredTests(workspaceDir)).exitCode, 0);

    let planCalls = 0;
    let fileChangeCalls = 0;
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        let body = '';
        request.on('data', chunk => {
            body += chunk;
        });
        request.on('end', () => {
            const payload = JSON.parse(body);
            const isFileEdit = payload.messages?.[0]?.content.includes('exactly this shape');
            if (isFileEdit) {
                fileChangeCalls += 1;
                return;
            }
            planCalls += 1;
            response.setHeader('Content-Type', 'application/x-ndjson');
            if (planCalls === 1) {
                response.write(`${JSON.stringify({ message: { content: 'Partial plan output' } })}\n`);
                return;
            }
            response.end(`${JSON.stringify({ message: { content: 'Ready to propose reviewed changes.' } })}\n`);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    assert.equal(await page.getByLabel('Agent model', { exact: true }).inputValue(), '');
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent generation timeout (seconds)').fill('5');
    await page.getByLabel('Agent task').fill('Create a minimal reviewable plan.');

    const timeoutInput = page.getByLabel('Agent generation timeout (seconds)');
    await timeoutInput.fill('4');
    assert.equal(await timeoutInput.evaluate(input => input.checkValidity()), false);
    assert.equal(planCalls, 0);

    await timeoutInput.fill('5');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Partial plan output', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByText('Plan generation timed out after 5 seconds.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('.nexcode-agent-plan').textContent(), 'Plan generation timed out. Partial output discarded.');
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), false);

    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Ready to propose reviewed changes.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Approve Plan', exact: true }).click();
    await timeoutInput.fill('4');
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await page.getByText('File change generation failed: Generation timeout must be a whole number between 5 and 600 seconds.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(fileChangeCalls, 0);

    await timeoutInput.fill('5');
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await page.getByText('File change generation timed out after 5 seconds.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('.nexcode-agent-change-preview').textContent(), 'No file change proposed.');
    assert.equal(await page.getByRole('button', { name: 'Apply Approved Changes', exact: true }).isEnabled(), false);
    assert.equal(planCalls, 2);
    assert.equal(fileChangeCalls, 1);
});

test('cancels active Agent generation when network permission changes', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-permission-'));
    t.after(() => cleanupDirectory(workspaceDir));
    let responseClosed = false;
    let closeResponse;
    const responseClosedPromise = new Promise(resolve => { closeResponse = resolve; });
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        request.on('end', () => {
            response.on('close', () => {
                responseClosed = true;
                closeResponse();
            });
            response.setHeader('Content-Type', 'application/x-ndjson');
            response.write(`${JSON.stringify({ message: { content: 'Partial plan output' } })}\n`);
        });
        request.resume();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
    }));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Create a minimal reviewable plan.');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Partial plan output', { exact: true }).waitFor({ timeout: 30_000 });

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Permissions', exact: true }).click();
    await page.getByLabel('Network access', { exact: true }).selectOption('deny');
    await page.getByText('Agent work cancelled because network or workspace-read permissions changed.', { exact: true })
        .waitFor({ timeout: 30_000 });

    assert.equal(await page.locator('.nexcode-agent-plan').textContent(), 'No plan generated.');
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), false);
    assert.equal(await Promise.race([
        responseClosedPromise.then(() => true),
        new Promise(resolve => setTimeout(() => resolve(false), 5000))
    ]), true, 'the provider stream should be aborted when network permission changes');
});

test('coordinates sequential role passes and discards a cancelled workflow', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-coordinator-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const requests = [];
    const roles = ['Architect', 'Developer', 'Testing', 'Security', 'Reviewer'];
    let resolveCancellationRequest;
    const cancellationRequest = new Promise(resolve => { resolveCancellationRequest = resolve; });
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Content-Type', 'application/x-ndjson');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        let body = '';
        request.on('data', chunk => {
            body += chunk;
        });
        request.on('end', () => {
            const payload = JSON.parse(body);
            requests.push(payload);
            if (requests.length === 7) resolveCancellationRequest();
            const role = roles.find(name => payload.messages?.[0]?.content.includes(`Role focus: ${name}.`));
            assert.ok(role, 'each coordinated request must identify its assigned role');
            if (requests.length === 7 && role === 'Developer') {
                response.write(`${JSON.stringify({ message: { content: '{"summary":"Partial' } })}\n`);
                return;
            }
            response.end(`${JSON.stringify({ message: { content: JSON.stringify({
                schemaVersion: 1,
                summary: `${role} finding ${requests.length}.`,
                findings: [],
                risks: [],
                nextSteps: []
            }) } })}\n`
                + `${JSON.stringify({ done: true })}\n`);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    assert.equal(await page.getByLabel('Agent model', { exact: true }).inputValue(), '');
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Review a safe, testable attendance feature proposal.');

    await page.getByRole('button', { name: 'Run Coordinated Plan', exact: true }).click();
    await page.getByText('Coordinated plan ready for review. 5 roles completed; nothing was applied.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(requests.length, 5);
    assert.deepEqual(requests.map(payload => roles.find(name =>
        payload.messages[0].content.includes(`Role focus: ${name}.`))), roles);
    assert.match(requests[0].messages[1].content, /\(none; you are first\)/);
    for (let index = 1; index < roles.length; index += 1) {
        assert.match(requests[index].messages[1].content, new RegExp(`${roles[index - 1]} finding ${index}\\.`));
    }
    const planText = await page.locator('.nexcode-agent-plan').textContent();
    for (const role of roles) {
        assert.match(planText, new RegExp(`${role}\\n${role} finding`));
    }
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), true);

    await page.getByRole('button', { name: 'Run Coordinated Plan', exact: true }).click();
    await cancellationRequest;
    await page.getByText('Developer role is reviewing the task...', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Cancel Plan', exact: true }).click();
    await page.getByText('Coordinated plan cancelled. Partial output discarded.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), false);
    assert.equal(requests.length, 7);
});

test('resumes coordinated roles after a provider failure without repeating completed roles', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-resume-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const requests = [];
    const roles = ['Architect', 'Developer', 'Testing', 'Security', 'Reviewer'];
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        let body = '';
        request.on('data', chunk => { body += chunk; });
        request.on('end', () => {
            const payload = JSON.parse(body);
            requests.push(payload);
            const role = roles.find(name => payload.messages?.[0]?.content.includes(`Role focus: ${name}.`));
            assert.ok(role);
            if (role === 'Developer' && requests.filter(item =>
                item.messages[0].content.includes('Role focus: Developer.')).length === 1) {
                response.statusCode = 503;
                response.end('Temporary provider failure.');
                return;
            }
            response.setHeader('Content-Type', 'application/x-ndjson');
            response.end(`${JSON.stringify({ message: { content: JSON.stringify({
                schemaVersion: 1,
                summary: `${role} finding.`,
                findings: [],
                risks: [],
                nextSteps: []
            }) } })}\n`
                + `${JSON.stringify({ done: true })}\n`);
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
    }));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Review a safe, testable attendance feature proposal.');

    await page.getByRole('button', { name: 'Run Coordinated Plan', exact: true }).click();
    await page.getByText(/Coordinated plan failed during Developer:/).waitFor({ timeout: 30_000 });
    assert.equal(requests.length, 2);
    assert.equal(await page.locator('.nexcode-agent-plan').textContent(), 'Architect\nArchitect finding.\n\n');
    await page.getByRole('button', { name: 'Resume Coordinated Plan', exact: true }).click();
    await page.getByText('Coordinated plan ready for review. 5 roles completed; nothing was applied.', { exact: true })
        .waitFor({ timeout: 30_000 });

    const requestedRoles = requests.map(payload => roles.find(name =>
        payload.messages[0].content.includes(`Role focus: ${name}.`)));
    assert.deepEqual(requestedRoles, ['Architect', 'Developer', 'Developer', 'Testing', 'Security', 'Reviewer']);
    assert.match(requests[2].messages[1].content, /"role":"Architect","summary":"Architect finding\."/);
    assert.doesNotMatch(await page.locator('.nexcode-agent-plan').textContent(), /Temporary provider failure/);
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), true);
});

test('applies one total timeout across all coordinated Agent roles', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-total-timeout-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const requests = [];
    const roles = ['Architect', 'Developer', 'Testing', 'Security', 'Reviewer'];
    let resolveSecondRoleRequest;
    const secondRoleRequest = new Promise(resolve => { resolveSecondRoleRequest = resolve; });
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        let body = '';
        request.on('data', chunk => { body += chunk; });
        request.on('end', () => {
            const payload = JSON.parse(body);
            requests.push(payload);
            if (requests.length === 2) resolveSecondRoleRequest();
            const role = roles.find(name => payload.messages?.[0]?.content.includes(`Role focus: ${name}.`));
            assert.ok(role);
            response.setHeader('Content-Type', 'application/x-ndjson');
            const result = JSON.stringify({
                schemaVersion: 1,
                summary: `${role} final finding.`,
                findings: [],
                risks: [],
                nextSteps: []
            });
            const split = Math.max(1, Math.floor(result.length / 2));
            response.write(`${JSON.stringify({ message: { content: result.slice(0, split) } })}\n`);
            const timer = setTimeout(() => {
                response.end(`${JSON.stringify({ message: { content: result.slice(split) } })}\n`
                    + `${JSON.stringify({ done: true })}\n`);
            }, 3000);
            response.on('close', () => clearTimeout(timer));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
    }));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent generation timeout (seconds)').fill('5');
    await page.getByLabel('Agent task').fill('Review a bounded task.');
    await page.getByRole('button', { name: 'Run Coordinated Plan', exact: true }).click();

    await secondRoleRequest;
    await page.getByText(
        "Coordinated plan timed out during Developer after 5 seconds total. Completed role findings remain in this session's memory; resume continues with a fresh timeout.",
        { exact: true }
    )
        .waitFor({ timeout: 30_000 });
    assert.equal(requests.length, 2, 'the shared timeout should stop before later role requests');
    const partialPlan = await page.locator('.nexcode-agent-plan').textContent();
    assert.match(partialPlan, /Architect/);
    assert.doesNotMatch(partialPlan, /Developer/);
    assert.equal(await page.getByRole('button', { name: 'Resume Coordinated Plan', exact: true }).isEnabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), false);
});

test('uses OpenAI-compatible, Gemini, and Anthropic providers with in-memory API keys', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-openai-compatible-'));
    t.after(() => cleanupDirectory(workspaceDir));
    await mkdir(path.join(workspaceDir, 'src'), { recursive: true });
    const received = [];
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Goog-Api-Key, X-Api-Key, Anthropic-Version');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Content-Type', 'application/json');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        let body = '';
        request.on('data', chunk => {
            body += chunk;
        });
        request.on('end', () => {
            const payload = JSON.parse(body);
            received.push({
                authorization: request.headers.authorization,
                geminiKey: request.headers['x-goog-api-key'],
                anthropicKey: request.headers['x-api-key'],
                anthropicVersion: request.headers['anthropic-version'],
                payload,
                url: request.url
            });
            if (request.url === '/v1/messages' && !payload.stream) {
                response.end(JSON.stringify({
                    content: [{
                        type: 'text',
                        text: JSON.stringify({ edits: [{ path: 'src/claude-note.txt', content: 'Claude proposal\n' }] })
                    }]
                }));
                return;
            }
            if (request.url.includes(':generateContent')) {
                response.end(JSON.stringify({
                    candidates: [{
                        content: {
                            parts: [{
                                text: JSON.stringify({
                                    edits: [{ path: 'src/gemini-note.txt', content: 'Gemini proposal\n' }]
                                })
                            }]
                        }
                    }]
                }));
                return;
            }
            response.setHeader('Content-Type', 'text/event-stream');
            if (request.url === '/v1/messages') {
                response.write('event: content_block_delta\n');
                response.write('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic Claude returned "}}\n\n');
                response.end('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"this plan."}}\n\n');
            } else if (request.url.includes('streamGenerateContent')) {
                response.write('data: {"candidates":[{"content":{"parts":[{"text":"Gemini provider returned "}]}}]}\n\n');
                response.end('data: {"candidates":[{"content":{"parts":[{"text":"this plan."}]}}]}\n\n');
            } else {
                response.write('data: {"choices":[{"delta":{"content":"OpenAI-compatible provider returned "}}]}\n\n');
                response.write('data: {"choices":[{"delta":{"content":"this plan."}}]}\n\n');
                response.end('data: [DONE]\n\n');
            }
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent AI provider', { exact: true }).selectOption('openai-compatible');
    await page.getByLabel('Agent endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1`);
    await page.getByLabel('Agent model', { exact: true }).fill('test-coder');
    await page.getByLabel('Agent API key', { exact: true }).fill('NEXCODE_EPHEMERAL_TEST_KEY');
    assert.equal(await page.getByLabel('Agent API key', { exact: true }).getAttribute('type'), 'password');
    await page.getByLabel('Agent task', { exact: true }).fill('Create a test plan.');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('OpenAI-compatible provider returned this plan.', { exact: true }).waitFor({ timeout: 30_000 });

    assert.equal(received.length, 1);
    assert.equal(received[0].url, '/v1/chat/completions');
    assert.equal(received[0].authorization, 'Bearer NEXCODE_EPHEMERAL_TEST_KEY');
    assert.equal(received[0].payload.model, 'test-coder');
    assert.equal(received[0].payload.stream, true);

    await page.getByLabel('Agent AI provider', { exact: true }).selectOption('gemini');
    await page.getByLabel('Agent endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1beta`);
    await page.getByLabel('Agent model', { exact: true }).fill('gemini-test');
    await page.getByLabel('Agent API key', { exact: true }).fill('NEXCODE_GEMINI_TEST_KEY');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Gemini provider returned this plan.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(received.length, 2);
    assert.equal(received[1].url, '/v1beta/models/gemini-test:streamGenerateContent?alt=sse');
    assert.equal(received[1].geminiKey, 'NEXCODE_GEMINI_TEST_KEY');
    assert.deepEqual(received[1].payload.systemInstruction, {
        parts: [{
            text: 'Role focus: Developer. Prioritize a minimal, maintainable implementation that fits local code conventions.\n'
                + 'Create a concise implementation plan. Use numbered steps. Include files to inspect, the proposed change, test command, and risks. Never claim changes were applied.'
        }]
    });

    await page.getByRole('button', { name: 'Approve Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await page.waitForFunction(() =>
        document.querySelector('.nexcode-agent-status')?.textContent !== 'Generating a file change for review...',
    { timeout: 30_000 });
    assert.equal(
        await page.locator('.nexcode-agent-status').textContent(),
        'Preview ready for 1 file change. Nothing has been applied.'
    );
    assert.equal(received.length, 3);
    assert.equal(received[2].url, '/v1beta/models/gemini-test:generateContent');
    assert.equal(received[2].geminiKey, 'NEXCODE_GEMINI_TEST_KEY');
    assert.equal(received[2].payload.generationConfig.responseMimeType, 'application/json');
    assert.match(await page.locator('.nexcode-agent-change-preview').textContent(), /Gemini proposal/);
    assert.equal(await readFile(path.join(workspaceDir, 'src/gemini-note.txt')).catch(() => undefined), undefined);

    await page.getByLabel('Agent AI provider', { exact: true }).selectOption('anthropic');
    await page.getByLabel('Agent endpoint', { exact: true }).fill(`http://127.0.0.1:${address.port}/v1`);
    await page.getByLabel('Agent model', { exact: true }).fill('claude-test');
    await page.getByLabel('Agent API key', { exact: true }).fill('NEXCODE_ANTHROPIC_TEST_KEY');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Anthropic Claude returned this plan.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(received.length, 4);
    assert.equal(received[3].url, '/v1/messages');
    assert.equal(received[3].anthropicKey, 'NEXCODE_ANTHROPIC_TEST_KEY');
    assert.equal(received[3].anthropicVersion, '2023-06-01');
    assert.equal(received[3].payload.stream, true);

    await page.getByRole('button', { name: 'Approve Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await page.getByText('Preview ready for 1 file change. Nothing has been applied.', { exact: true })
        .waitFor({ timeout: 30_000 });
    assert.equal(received.length, 5);
    assert.equal(received[4].url, '/v1/messages');
    assert.equal(received[4].anthropicKey, 'NEXCODE_ANTHROPIC_TEST_KEY');
    assert.equal(received[4].payload.stream, false);
    assert.match(await page.locator('.nexcode-agent-change-preview').textContent(), /Claude proposal/);
    assert.equal(await readFile(path.join(workspaceDir, 'src/claude-note.txt')).catch(() => undefined), undefined);
    const storedValues = await page.evaluate(() => Array.from({ length: window.localStorage.length }, (_, index) => {
        const key = window.localStorage.key(index);
        return key ? window.localStorage.getItem(key) : '';
    }).join('\n'));
    assert.doesNotMatch(storedValues, /NEXCODE_EPHEMERAL_TEST_KEY/);
    assert.doesNotMatch(storedValues, /NEXCODE_GEMINI_TEST_KEY/);
    assert.doesNotMatch(storedValues, /NEXCODE_ANTHROPIC_TEST_KEY/);
});

test('shows requirement status from matching workspace evidence', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-requirements-'));
    t.after(() => cleanupDirectory(parentDir));
    const workspaceDir = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspaceDir, { recursive: true });
    await writeFile(path.join(workspaceDir, 'src', 'alias-entry.js'),
        "import { aliasTarget } from '@/alias-target';\nexport { aliasTarget };\n");
    await writeFile(path.join(workspaceDir, 'src', 'alias-target.js'), 'export const aliasTarget = true;\n');
    await writeFile(path.join(workspaceDir, 'jsconfig.base.json'), JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } }
    }, null, 2));
    await writeFile(path.join(workspaceDir, 'jsconfig.json'), JSON.stringify({
        extends: ['./jsconfig.base.json']
    }, null, 2));
    const requirementsPath = path.join(workspaceDir, '.nexcode', 'requirements.json');
    const requirements = JSON.parse(await readFile(requirementsPath, 'utf8'));
    requirements.requirements[0].sourceFiles.push('src/alias-entry.js');
    await writeFile(requirementsPath, JSON.stringify(requirements, null, 2));
    assert.equal((await new TestExecutionServiceImpl().runDeclaredTests(workspaceDir)).exitCode, 0);

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Requirements', exact: true }).click();
    await page.getByText('2 verified / 2 requirements').waitFor({ timeout: 30_000 });
    await page.getByText('A student can be registered with a unique student ID.', { exact: true })
        .waitFor({ timeout: 30_000 });
    await page.getByText('Attendance can be recorded for a registered student on a given date.', { exact: true })
        .waitFor({ timeout: 30_000 });
    const expectedEvidence = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'));
    await page.getByText(`node:test • exit 0 • ${expectedEvidence.finishedAt}`, { exact: true })
        .waitFor({ timeout: 30_000 });
    await page.getByText(/Passed • test\/attendance.test.js#registers-a-student/)
        .waitFor({ timeout: 30_000 });
    const filterTests = page.getByLabel('Filter declared tests');
    // Emulate exact CSS viewports even when the Windows runner has a smaller desktop.
    const metrics = await page.context().newCDPSession(page);
    const outcome = page.getByLabel('Test outcome', { exact: true });
    const results = page.locator('.nx-tests li:visible');
    await mkdir('release-evidence/desktop', { recursive: true });
    try {
        for (const [width, height] of [[1024, 768], [1280, 850], [1920, 1080]]) {
            await metrics.send('Emulation.setDeviceMetricsOverride', {
                width, height, deviceScaleFactor: 1, mobile: false
            });
            await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h,
                [width, height], { timeout: 5000 });
            await filterTests.click();
            await filterTests.fill('registers-a-student');
            assert.equal(await results.count(), 1);
            await outcome.click({ trial: true });
            await outcome.selectOption('failed');
            assert.equal(await results.count(), 0);
            await outcome.selectOption('passed');
            assert.equal(await results.count(), 1);
            await results.getByRole('button').click({ trial: true });
            await page.screenshot({ path: `release-evidence/desktop/test-explorer-${width}x${height}.png` });
            await outcome.selectOption('all');
            await filterTests.fill('');
            assert.equal(await results.count(), expectedEvidence.tests.length);
        }
    } finally {
        await metrics.send('Emulation.clearDeviceMetricsOverride');
        await metrics.detach();
    }
    await page.getByRole('button', { name: 'Run declared tests for Attendance fixture' }).click();
    await page.getByText('Blocked: test execution requires a trusted workspace.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8')).finishedAt, expectedEvidence.finishedAt);


    await page.getByRole('button', { name: 'Open source file src/attendance-register.js' }).first().click();
    await page.locator('.lm-TabBar-tabLabel').filter({ hasText: 'attendance-register.js' }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Open test file test/attendance.test.js' }).first().click();
    await page.locator('.lm-TabBar-tabLabel').filter({ hasText: 'attendance.test.js' }).waitFor({ timeout: 30_000 });

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Architecture', exact: true }).click();
    await page.getByText('2D Requirement, Evidence & Source Topology', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByText(/Coverage: analyzed \d+ files from \d+ declared files/)
        .waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Open src/attendance-register.js', exact: true }).getByText('src/attendance-register.js', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Open src/alias-target.js', exact: true }).waitFor({ timeout: 30_000 });
    await page.locator('.nexcode-architecture-edge-import').first().waitFor({ timeout: 30_000 });

    await page.screenshot({path:'release-evidence/desktop/architecture-map.png'});
    await page.getByRole('button', {name:'Workspace tools', exact:true}).click();
    await page.locator('dialog.nx-studios').getByRole('button', {name:'Requirements', exact:true}).click();
    await writeFile(path.join(workspaceDir, 'src/attendance-register.js'),
        `${await readFile(path.join(workspaceDir, 'src/attendance-register.js'), 'utf8')}\n// evidence invalidated\n`);
    await page.getByText('0 verified / 2 requirements').waitFor({ timeout: 30_000 });
});

test('adds a requirement through the Requirements Studio', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-requirement-create-'));
    t.after(() => cleanupDirectory(parentDir));
    const workspaceDir = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspaceDir, { recursive: true });
    assert.equal((await new TestExecutionServiceImpl().runDeclaredTests(workspaceDir)).exitCode, 0);
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Requirements', exact: true }).click();
    await page.getByText('2 verified / 2 requirements').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Add requirement to Attendance fixture' }).click();
    await page.getByLabel('Requirement ID', { exact: true }).fill('REQ-REPORT-001');
    await page.getByLabel('Requirement statement', { exact: true }).fill('A report can be exported.');
    await page.getByLabel('Acceptance criteria', { exact: true }).fill('The report includes the selected date range.');
    await page.getByLabel('Source files', { exact: true }).fill('src/attendance-register.js');
    await page.getByLabel('Linked tests', { exact: true }).fill('test/attendance.test.js#records-attendance-for-a-registered-student');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.waitForTimeout(500);
    assert.equal(
        await page.locator('.nexcode-requirement-form').count(),
        1,
        await page.locator('.nexcode-requirements-content').innerText()
    );
    page.on('dialog', dialog => {
        void dialog.accept();
    });
    await page.getByRole('button', { name: 'Save Requirement', exact: true }).click();

    await page.getByText('0 verified / 3 requirements').waitFor({ timeout: 30_000 });
    const newRequirement = page.locator('.nexcode-requirement-card').filter({ hasText: 'REQ-REPORT-001' });
    await newRequirement.getByText('A report can be exported.', { exact: true }).waitFor();
    await newRequirement.getByText('Unverified', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit requirement REQ-REPORT-001' }).click();
    const editForm = page.getByRole('form', { name: 'Edit project requirement' });
    await editForm.getByLabel('Requirement statement').fill('Reports can be exported for a chosen date range.');
    await editForm.getByLabel('Acceptance criteria').fill('The report includes the selected date range and attendance totals.');
    await editForm.getByRole('button', { name: 'Update Requirement', exact: true }).click();
    await page.getByText('Reports can be exported for a chosen date range.', { exact: true }).waitFor();
    let manifest = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'requirements.json'), 'utf8'));
    assert.deepEqual(manifest.requirements.at(-1).acceptanceCriteria, [
        'The report includes the selected date range and attendance totals.'
    ]);

    await page.getByRole('button', { name: 'Delete requirement REQ-REPORT-001' }).click();
    await page.getByText('0 verified / 2 requirements').waitFor({ timeout: 30_000 });
    manifest = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'requirements.json'), 'utf8'));
    assert.equal(manifest.requirements.some(requirement => requirement.id === 'REQ-REPORT-001'), false);
});

test('runs declared tests from the Requirements Studio and records evidence', { timeout: 90_000 }, async t => {
    const parentDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-requirement-tests-'));
    t.after(() => cleanupDirectory(parentDir));
    const workspaceDir = path.join(parentDir, 'attendance');
    await cp(path.resolve('tests/fixtures/attendance'), workspaceDir, { recursive: true });
    assert.equal((await new TestExecutionServiceImpl().runDeclaredTests(workspaceDir)).exitCode, 0);
    const initialEvidence = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'));

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Requirements', exact: true }).click();
    await page.getByText('2 verified / 2 requirements').waitFor({ timeout: 30_000 });
    const runTests = page.getByRole('button', { name: 'Run declared tests for Attendance fixture' });
    assert.equal(await runTests.count(), 1);
    assert.equal(await runTests.isEnabled(), true, await page.locator('.nexcode-requirements-content').innerText());
    page.on('dialog', dialog => {
        void dialog.accept();
    });
    await runTests.click();
    await page.waitForFunction(
        () => (document.querySelector('.nexcode-requirements-test-run-status')?.textContent?.length ?? 0) > 0,
        null,
        { timeout: 5_000 }
    );
    let evidence;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
        try {
            evidence = JSON.parse(await readFile(path.join(workspaceDir, '.nexcode', 'evidence.json'), 'utf8'));
            if (evidence.finishedAt !== initialEvidence.finishedAt) {
                break;
            }
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    await page.getByText(/Test run finished: 4 passed, 0 failed/).waitFor({ timeout: 30_000 });
    await page.getByText('2 verified / 2 requirements').waitFor({ timeout: 30_000 });
    const requirementsContent = await page.locator('.nexcode-requirements-content').innerText();
    assert.match(requirementsContent, /2 verified \/ 2 requirements/, requirementsContent);
    assert.equal(await page.locator('.nexcode-requirements-test-run-status').count(), 1);
    assert.equal(evidence.exitCode, 0);
    assert.equal(evidence.tests.length, 4);
    const runStatus = await page.locator('.nexcode-requirements-test-run-status').textContent();
    assert.match(runStatus ?? '', /Test run finished: 4 passed, 0 failed/);
    assert.equal(await runTests.isEnabled(), true);
    await page.getByText('Archived evidence (historical only)', { exact: true }).click();
    await page.locator('.nexcode-requirements-evidence').getByText(initialEvidence.finishedAt, { exact: false }).first().waitFor({ timeout: 30_000 });
    assert.notEqual(
        evidence.finishedAt,
        initialEvidence.finishedAt,
        `Evidence was not refreshed; Requirements Studio status: ${JSON.stringify(runStatus)}`
    );
});

test('opens, edits, and saves a file with external network access blocked', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-editor-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const filePath = path.join(workspaceDir, 'sample.txt');
    await writeFile(filePath, 'Initial text\n');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.keyboard.press('Control+Shift+E');
    await page.route('**/*', route => {
        const { hostname } = new URL(route.request().url());
        return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
            ? route.continue()
            : route.abort();
    });
    const fileEntry = page.getByText(path.basename(filePath), { exact: true });
    await fileEntry.waitFor({ timeout: 30_000 });
    await fileEntry.dblclick();

    const editor = page.locator('.monaco-editor');
    await editor.waitFor({ timeout: 30_000 });
    await editor.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Saved from NEXCODE');
    await page.keyboard.press('Control+Shift+P');
    await runPaletteCommand(page, page.locator('.quick-input-widget input'), 'Encrypted Draft Recovery');
    const recovery = page.locator('dialog.nx-recovery');
    await recovery.getByLabel('Recovery passphrase').fill('desktop fixture only');
    await recovery.getByText('Save snapshot', { exact: true }).click();
    await recovery.getByRole('status').filter({ hasText: /saved|failed|Open |Enter /i }).waitFor({ timeout: 15000 });
    assert.match(await recovery.getByRole('status').innerText(), /Encrypted snapshot saved/);
    await recovery.getByLabel('Recovery passphrase').fill('desktop fixture only');
    await recovery.getByText('Recover', { exact: true }).click();
    await recovery.getByLabel('Recovered text').waitFor({ timeout: 15000 });
    assert.equal(await recovery.getByLabel('Recovered text').inputValue(), 'Saved from NEXCODE');
    assert.equal(await readFile(filePath, 'utf8'), 'Initial text\n');
    await recovery.getByLabel('Recovery passphrase').fill('auto desktop fixture');
    await recovery.getByText('Enable auto', { exact: true }).click();
    await recovery.getByText(/Automatic recovery enabled/).waitFor({ timeout: 15000 });
    await recovery.getByText('Close', { exact: true }).click();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' unsaved');
    await page.waitForTimeout(3000);
    await page.keyboard.press('Control+Shift+P');
    await runPaletteCommand(page, page.locator('.quick-input-widget input'), 'Encrypted Draft Recovery');
    await recovery.getByText('Stop auto', { exact: true }).click();
    await recovery.getByLabel('Recovery passphrase').fill('auto desktop fixture');
    await recovery.getByText('Recover auto', { exact: true }).click();
    await recovery.getByLabel('Recovered text').waitFor({ timeout: 15000 });
    assert.equal(await recovery.getByLabel('Recovered text').inputValue(), 'Saved from NEXCODE unsaved');
    await recovery.getByLabel('Recovery passphrase').fill('desktop fixture only');
    await recovery.getByText('Recover', { exact: true }).click();
    await recovery.getByLabel('Recovered text').waitFor({ timeout: 15000 });
    assert.equal(await recovery.getByLabel('Recovered text').inputValue(), 'Saved from NEXCODE');
    await recovery.getByText('Close', { exact: true }).click();
    await editor.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('Saved from NEXCODE');
    await page.keyboard.press('Control+S');

    let savedText = '';
    for (let attempt = 0; attempt < 20; attempt++) {
        savedText = await readFile(filePath, 'utf8');
        if (savedText === 'Saved from NEXCODE') {
            break;
        }
        await page.waitForTimeout(100);
    }
    assert.equal(savedText, 'Saved from NEXCODE');
    // Disk writes can complete before Monaco receives the clean model notification.
    await page.locator('.lm-TabBar-tab.theia-mod-dirty').waitFor({ state: 'detached', timeout: 10000 });
    await page.locator('.lm-TabBar-tab.lm-mod-current').filter({hasText:'sample.txt'}).locator('.lm-TabBar-tabCloseIcon').click();
    await editor.waitFor({ state: 'hidden', timeout: 10000 });
    await page.unrouteAll({ behavior: 'wait' });
});

test('creates files and folders from Explorer', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-files-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);

    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.keyboard.press('Control+Shift+E');
    await page.getByTitle('New File...').click();
    const newFileInput = page.getByPlaceholder('File Name');
    await newFileInput.fill('created.txt');
    await newFileInput.press('Enter');

    const createdFile = path.join(workspaceDir, 'created.txt');
    await waitForPath(createdFile);
    await page.locator('.monaco-editor').waitFor({ timeout: 30_000 });
    const explorer = page.getByRole('tabpanel', { name: /Explorer/ });
    await explorer
        .getByText('created.txt', { exact: true })
        .waitFor({ timeout: 30_000 });

    await page.getByTitle('New Folder...').click();
    const newFolderInput = page.getByPlaceholder('Folder Name');
    await newFolderInput.fill('created-folder');
    await newFolderInput.press('Enter');
    await waitForPath(path.join(workspaceDir, 'created-folder'));
    await explorer.getByText('created-folder', { exact: true }).waitFor({ timeout: 30_000 });

});

test('shows Git branch and commits changes through the workbench', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-ui-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const git = args => execFileSync('git', args, { cwd: workspaceDir, stdio: 'ignore' });
    git(['init', '-q']);
    git(['config', 'user.email', 'nexcode@example.invalid']);
    git(['config', 'user.name', 'NEXCODE Test']);
    await writeFile(path.join(workspaceDir, 'sample.txt'), 'initial\n');
    git(['add', '.']);
    git(['commit', '-qm', 'initial']);
    git(['branch', '-M', 'main']);
    git(['switch', '-qc', 'feature']);
    git(['switch', '-q', 'main']);
    await writeFile(path.join(workspaceDir, 'sample.txt'), 'changed\n');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Git', exact: true }).click();
    await page.getByText('On main • 1 changed path', { exact: true }).waitFor({ timeout: 30_000 });
    await page.locator('.nexcode-git-content summary').click();
    const branchSelector = page.getByLabel('Git branch', { exact: true });
    await page.getByLabel('New Git branch', { exact: true }).fill('topic');
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Create Branch', exact: true }).click();
    await page.getByText('Created and switched to topic.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await branchSelector.inputValue(), 'topic');
    await branchSelector.selectOption({ label: 'main' });
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Switch Branch', exact: true }).click();
    await page.getByText('Switched to main.', { exact: true }).waitFor({ timeout: 30_000 });
    await branchSelector.selectOption({ label: 'feature' });
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Switch Branch', exact: true }).click();
    await page.getByText('Switched to feature.', { exact: true }).waitFor({ timeout: 30_000 });
    await branchSelector.selectOption({ label: 'main' });
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Switch Branch', exact: true }).click();
    await page.getByText('Switched to main.', { exact: true }).waitFor({ timeout: 30_000 });
    await branchSelector.selectOption({ label: 'topic' });
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Delete Selected Branch', exact: true }).click();
    await page.getByText('Deleted branch topic.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.doesNotMatch(execFileSync('git', ['branch', '--list', 'topic'], { cwd: workspaceDir, encoding: 'utf8' }), /topic/);
    assert.ok((await page.locator('.nexcode-git-result').textContent()).includes('BRANCH\nmain'));
    assert.ok((await page.locator('.nexcode-git-result').textContent()).includes('CONFLICTS\nnone'));

    await page.getByRole('button', {name:'Project Pulse', exact:true}).click();
    const pulse = page.getByRole('dialog',{name:'Project Pulse'});
    await pulse.getByText(/Backend online/).waitFor({timeout:15000});
    await pulse.getByText(/Round trip \d+ ms · Backend queue \d+ ms/).waitFor({timeout:10000});
    await pulse.getByText(/MiB$/).first().waitFor({timeout:15000});
    await pulse.getByText('Check Git',{exact:true}).click();
    const summary = pulse.getByLabel('Repository summary');
    await summary.filter({hasText: /conflicts|unavailable/}).waitFor({timeout:15000});
    const changedPaths = execFileSync('git', ['status','--porcelain=v1','--untracked-files=all','-z'],
        {cwd: workspaceDir, encoding:'utf8'}).split('\0').filter(Boolean);
    assert.ok(changedPaths.includes(' M sample.txt'));
    assert.equal(await summary.textContent(), 'main · ' + changedPaths.length + ' changed · 0 conflicts');
    await page.screenshot({path:'release-evidence/desktop/project-pulse.png'});
    const recent = pulse.locator('summary');
    await recent.click();
    await pulse.locator('li').filter({ hasText: 'Updating Git' }).first().waitFor({ timeout: 10000 });
    await pulse.getByRole('button', {name:'Clear history'}).click();
    assert.equal(await recent.textContent(), 'Recent operations (0)');
    await pulse.getByText('Close',{exact:true}).click();
    await page.getByRole('button', { name: 'Review unstaged diff for sample.txt', exact: true }).click();
    assert.equal(await page.getByLabel('Git file path', { exact: true }).inputValue(), 'sample.txt');
    await page.getByRole('button', { name: 'Review Diff', exact: true }).click();
    await page.getByText('Reviewed unstaged diff for sample.txt.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.locator(".nexcode-git-hunk").first().click();
    await page.getByText("Opened sample.txt in the editor.", { exact: true }).waitFor({ timeout: 15000 });
    assert.match(await page.locator('.nexcode-git-result').textContent(), /-initial[\s\S]*\+changed/);

    page.on('dialog', dialog => {
        void dialog.accept();
    });
    await page.getByRole('button', { name: 'Stage File', exact: true }).click();
    await page.getByText('Staged sample.txt.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Review staged diff', { exact: true }).check();
    await page.getByRole('button', { name: 'Review Diff', exact: true }).click();
    await page.getByText('Reviewed staged diff for sample.txt.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.match(await page.locator('.nexcode-git-result').textContent(), /-initial[\s\S]*\+changed/);
    await page.getByRole('button', { name: 'Unstage File', exact: true }).click();
    await page.getByText('Unstaged sample.txt.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: workspaceDir, encoding: 'utf8' }), /^ M sample\.txt$/m);

    await page.getByRole('button', { name: 'Stage File', exact: true }).click();
    await page.getByText('Staged sample.txt.', { exact: true }).waitFor({ timeout: 30_000 });
    await writeFile(path.join(workspaceDir, 'untouched.txt'), 'leave this file uncommitted\n');
    await page.getByRole('button', { name: 'Review untracked diff for untouched.txt' }).waitFor({ timeout: 15000 });
    await page.getByLabel('Commit message', { exact: true }).fill('NEXCODE desktop smoke');
    await page.getByRole('button', { name: 'Commit Staged', exact: true }).click();
    await page.getByText('Commit completed.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: workspaceDir, encoding: 'utf8' }), /^\?\? untouched\.txt$/m);
    await Promise.all(Array.from({ length: 104 }, (_, i) =>
        writeFile(path.join(workspaceDir, 'page-' + i + '.txt'), 'new file')));
    await page.getByText('1–100 of 105 paths', { exact: true }).waitFor({ timeout: 30000 });
    const pathSearch = page.getByLabel('Filter changed paths', {exact:true});
    await pathSearch.fill('UNTOUCHED');
    await page.getByText('1 of 105 paths match', {exact:true}).waitFor({timeout:8000});
    await pathSearch.press('Enter');
    await page.getByText('Reviewed unstaged diff for untouched.txt.', {exact:true}).waitFor({timeout:12000});
    await page.screenshot({path:'release-evidence/desktop/git-filter.png'});
    await pathSearch.fill('nonexistent-file-1234567');
    await page.getByText('0 of 105 paths match', {exact:true}).waitFor({timeout:5000});
    await pathSearch.fill('');
    await page.getByRole('button', { name: 'Next paths', exact: true }).click();
    await page.getByText('101–105 of 105 paths', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Review untracked diff for untouched.txt' }).waitFor();
    await page.getByRole('button', { name: 'Previous paths', exact: true }).click();
    await page.getByText('1–100 of 105 paths', { exact: true }).waitFor();
});

test('shows merge conflicts and opens a conflicted file for manual resolution', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-git-conflict-ui-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const git = args => execFileSync('git', args, { cwd: workspaceDir, stdio: 'ignore' });
    git(['init', '-q']);
    git(['config', 'user.email', 'nexcode@example.invalid']);
    git(['config', 'user.name', 'NEXCODE Test']);
    await writeFile(path.join(workspaceDir, 'conflict.txt'), 'base\n');
    git(['add', '.']);
    git(['commit', '-qm', 'base']);
    git(['branch', '-M', 'main']);
    git(['checkout', '-qb', 'feature']);
    await writeFile(path.join(workspaceDir, 'conflict.txt'), 'feature\n');
    git(['commit', '-qam', 'feature change']);
    git(['checkout', '-q', 'main']);
    await writeFile(path.join(workspaceDir, 'conflict.txt'), 'main\n');
    git(['commit', '-qam', 'main change']);
    let mergeError;
    try {
        execFileSync('git', ['merge', 'feature'], { cwd: workspaceDir, encoding: 'utf8' });
    } catch (error) {
        mergeError = error;
    }
    assert.ok(mergeError);
    assert.match(`${mergeError.stdout ?? ''}${mergeError.stderr ?? ''}`, /CONFLICT/);

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Git', exact: true }).click();
    await page.getByText('On main • 1 changed path • 1 conflict', { exact: true }).waitFor({ timeout: 30_000 });
    assert.match(await page.locator('.nexcode-git-result').textContent(), /CONFLICTS\nUU conflict\.txt/);
    await page.getByLabel('Git file path', { exact: true }).fill('conflict.txt');
    await page.getByRole('button', { name: 'Open Selected File', exact: true }).click();
    await page.getByText('Opened conflicted file conflict.txt. Resolve conflict markers, then stage the file.', { exact: true })
        .waitFor({ timeout: 30_000 });
    await page.locator('.monaco-editor').waitFor({ state: 'visible', timeout: 30_000 });
    assert.match(await readFile(path.join(workspaceDir, 'conflict.txt'), 'utf8'), /<<<<<<< HEAD/);
    page.once('dialog', dialog => void dialog.accept());
    await page.getByRole('button', { name: 'Resolve with Current Branch', exact: true }).click();
    try {
        await page.getByText(/Resolved conflict\.txt with the current branch version and staged it\. Checkpoint:/)
            .waitFor({ timeout: 30_000 });
        await page.locator('.nexcode-git-result').filter({hasText:/CONFLICTS\nnone/}).waitFor({timeout:15000});
    } catch (error) {
        console.log('Conflict status', await page.locator('.nx-git-feedback, .nexcode-git-status').allTextContents());
        throw error;
    }
    assert.equal((await readFile(path.join(workspaceDir, 'conflict.txt'), 'utf8')).replace(/\r\n/g, '\n'), 'main\n');
    assert.match(await page.locator('.nexcode-git-result').textContent(), /CONFLICTS\nnone/);
});

test('shows retained Parallel Reality worktree management', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-parallel-list-'));
    t.after(() => cleanupDirectory(workspaceDir));
    execFileSync('git', ['init', '-q'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.email', 'nexcode@example.invalid'], { cwd: workspaceDir });
    execFileSync('git', ['config', 'user.name', 'NEXCODE Test'], { cwd: workspaceDir });
    await writeFile(path.join(workspaceDir, 'README.md'), 'Parallel Reality cleanup fixture\n');
    execFileSync('git', ['add', '.'], { cwd: workspaceDir });
    execFileSync('git', ['commit', '-qm', 'fixture'], { cwd: workspaceDir });

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Parallel Reality', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh Realities', exact: true }).click();
    await page.getByText('No retained reality worktrees found.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('button', { name: 'Remove Selected', exact: true }).isDisabled(), true);
});

test('analyzes saved cross-file TypeScript sources through the Languages view', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-language-'));
    t.after(() => cleanupDirectory(workspaceDir));
    await writeFile(path.join(workspaceDir, 'model.ts'), 'export function total(value: number) { return value + 1; }');
    await writeFile(path.join(workspaceDir, 'main.ts'), "import { total } from './model'; const value = total('wrong');");
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trust = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trust.waitFor({ timeout: 30_000 });
    await trust.click();
    await page.keyboard.press('Control+Shift+E');
    await page.getByText('main.ts', { exact: true }).first().dblclick();
    await page.locator('[data-mode-id="typescript"]').first().waitFor();
    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Languages', exact: true }).click();
    await page.getByLabel('Stack trace', {exact:true}).fill('TypeError: missing\n    at run (main.ts:1:3)');
    await page.getByRole('button', {name:'Analyze stack trace',exact:true}).click();
    await page.locator('.nx-trace-results button').filter({hasText:'main.ts:1:3'}).first().waitFor();
    await page.getByRole('button', {name:'Clear traces',exact:true}).click();
    assert.equal(await page.locator('.nx-trace-results button').count(),0);
    await page.getByLabel('Live JS/TS diagnostics').check();
    // The unopened dependency must resolve and report the argument type mismatch.
    const issue = page.locator('.nx-live-locations button').filter({ hasText: 'TS2345' }).first();
    await issue.waitFor({ timeout: 30000 });
    await issue.click();
    await page.locator('[data-mode-id="typescript"]').first().waitFor();
    // Navigation can leave the sidebar visible. The View action is a toggle.
    const liveChecks = page.getByLabel('Live JS/TS diagnostics');
    if (!await liveChecks.isVisible()) {
        await page.getByText('View', { exact: true }).click();
        await page.getByRole('menuitem', { name: 'Languages', exact: true }).click();
    }
    await page.getByLabel('Live JS/TS diagnostics').uncheck();
    await page.locator('.nx-icons summary').click();
    await page.getByLabel('Icon language').selectOption('ts');
    await page.getByLabel('Icon label').fill('TX');
    await page.getByRole('button', { name: 'Save icon', exact: true }).click();
    await page.getByText('TypeScript icon saved.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Reset icon', exact: true }).click();
    await page.getByText('TypeScript icon reset.', { exact: true }).waitFor();
    await page.locator('.nx-icons summary').click();
    await page.getByRole('textbox', { name: 'Source paths' }).fill('main.ts\nmodel.ts');
    await page.getByLabel('Cursor offset', { exact: true }).fill('47');
    await page.getByRole('button', { name: 'Analyze saved sources' }).click();
    await page.getByText(/main\.ts:1:\d+ TS2345/).waitFor({ timeout: 30_000 });
    await page.getByLabel('Filter code locations').fill('function total');
    await page.getByRole('button', { name: /function total — model.ts/ }).click();
    await page.locator('.lm-TabBar-tabLabel').filter({ hasText: 'model.ts' }).waitFor({ timeout: 30_000 });
    if (!await liveChecks.isVisible()) {
        await page.getByText('View', { exact: true }).click();
        await page.getByRole('menuitem', { name: 'Languages', exact: true }).click();
    }
    await page.getByLabel('Stack trace', {exact:true}).fill('main.ts(1,50): error TS2345: wrong argument');
    await page.getByRole('button', {name:'Analyze stack trace',exact:true}).click();
    await page.locator('.nx-trace-results button').filter({hasText:'main.ts:1:50'}).click();
    await page.locator('.monaco-editor .view-lines').filter({hasText:'wrong'}).first().waitFor();
    await page.screenshot({path:'release-evidence/desktop/trace-navigation.png'});
});

test('finds matching text in workspace files', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-search-'));
    t.after(() => cleanupDirectory(workspaceDir));
    await writeFile(path.join(workspaceDir, 'search-sample.txt'), 'UNIQUE_NEXCODE_SEARCH_MARKER');
    // Verify the exact bundled search executable before interacting with the workbench.
    const { rgPath } = require('@vscode/ripgrep');
    const rawMatch = execFileSync(rgPath, ['--json', '--fixed-strings', '--', 'UNIQUE_NEXCODE_SEARCH_MARKER', workspaceDir], { encoding: 'utf8' });
    assert.ok(rawMatch.split('\n').filter(Boolean).map(line => JSON.parse(line))
        .some(item => item.type === 'match' && item.data.lines.text.includes('UNIQUE_NEXCODE_SEARCH_MARKER')));

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: "No, I don't trust the authors" });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    // Active editor names can prefix the title. Require the actual fixture in the Explorer.
    await page.keyboard.press('Control+Shift+E');
    await page.getByText('search-sample.txt', { exact: true }).first().waitFor({ timeout: 30_000 });
    await page.keyboard.press('Control+Shift+F');
    const searchInput = page.locator('#search-input-field');
    await searchInput.waitFor({ timeout: 30_000 });
    await enterWorkspaceQuery(searchInput, 'UNIQUE_NEXCODE_SEARCH_MARKER');
    const fileResult = page.locator('.result-head .file-name').filter({ hasText: /^search-sample\.txt$/ });
    try {
        await fileResult.waitFor({ timeout: 30_000 });
    } catch (error) {
        await mkdir('release-evidence/desktop', { recursive: true });
        await page.screenshot({ path: 'release-evidence/desktop/search-failure.png' });
        await writeFile('release-evidence/desktop/search-failure.txt', await page.locator('body').innerText());
        throw error;
    }
    const fileRow = fileResult.locator('xpath=ancestor::*[@role="treeitem"][1]');
    if (await fileRow.count() && await fileRow.getAttribute('aria-expanded') === 'false') {
        await fileRow.locator('.theia-ExpansionToggle').click();
    }
    // Match the rendered Theia result line, not a virtual-list implementation detail.
    const result = page.locator('.resultLine[title="UNIQUE_NEXCODE_SEARCH_MARKER"]');
    try {
        await result.waitFor({ timeout: 30_000 });
    } catch (error) {
        await mkdir('release-evidence/desktop', { recursive: true });
        await page.screenshot({ path: 'release-evidence/desktop/search-failure.png' });
        await writeFile('release-evidence/desktop/search-failure.txt', await page.locator('body').innerText());
        throw error;
    }
    await result.dblclick();

    const editor = page.locator('.monaco-editor');
    await editor.waitFor({ timeout: 30_000 });
    await editor.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type('NEXCODE_SEARCH_REPLACED');
    await page.keyboard.press('Control+S');

    let updatedText = '';
    for (let attempt = 0; attempt < 100; attempt++) {
        updatedText = await readFile(path.join(workspaceDir, 'search-sample.txt'), 'utf8');
        if (updatedText === 'NEXCODE_SEARCH_REPLACED') {
            break;
        }
        await page.waitForTimeout(100);
    }
    assert.equal(updatedText, 'NEXCODE_SEARCH_REPLACED');
});

test('runs a command in the integrated terminal', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-terminal-'));
    const outputFile = path.join(workspaceDir, 'terminal-smoke.txt');
    const { page } = await openWorkbench(t, workspaceDir);
    t.after(() => cleanupDirectory(workspaceDir));

    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('Terminal', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'New Terminal Ctrl+~' }).click();
    const terminal = page.locator('.xterm').first();
    await terminal.waitFor({ state: 'visible', timeout: 30_000 });
    await terminal.click();
    const terminalInput = page.locator('.xterm-helper-textarea').first();
    await terminalInput.waitFor({ timeout: 30_000 });
    await terminalInput.focus();
    await page.waitForTimeout(1_000);
    await terminalInput.pressSequentially(`cmd.exe /c echo NEXCODE_TERMINAL_OK > "${outputFile}"`);
    await terminalInput.press('Enter');

    let output = '';
    for (let attempt = 0; attempt < 100; attempt++) {
        try {
            output = await readFile(outputFile, 'utf8');
            if (output.trim() === 'NEXCODE_TERMINAL_OK') {
                break;
            }
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
        }
        await page.waitForTimeout(100);
    }
    assert.equal(output.trim(), 'NEXCODE_TERMINAL_OK');

    await page.getByText('Terminal', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'New Terminal Ctrl+~' }).click();
    await page.waitForTimeout(500);
    const terminals = page.locator('.xterm');
    assert.ok(await terminals.count() >= 2);

    const secondTerminal = terminals.last();
    await secondTerminal.click();
    const secondTerminalInput = page.locator('.xterm-helper-textarea').last();
    await secondTerminalInput.waitFor({ timeout: 30_000 });
    await secondTerminalInput.focus();
    const secondOutputFile = path.join(workspaceDir, 'second-terminal-smoke.txt');
    await secondTerminalInput.pressSequentially(`cmd.exe /c echo NEXCODE_SECOND_TERMINAL_OK > "${secondOutputFile}"`);
    await secondTerminalInput.press('Enter');

    let secondOutput = '';
    for (let attempt = 0; attempt < 100; attempt++) {
        try {
            secondOutput = await readFile(secondOutputFile, 'utf8');
            if (secondOutput.trim() === 'NEXCODE_SECOND_TERMINAL_OK') {
                break;
            }
        } catch (error) {
            if (error.code !== 'ENOENT') {
                throw error;
            }
        }
        await page.waitForTimeout(100);
    }
    assert.equal(secondOutput.trim(), 'NEXCODE_SECOND_TERMINAL_OK');

    await secondTerminalInput.pressSequentially('exit');
    await secondTerminalInput.press('Enter');

    await terminalInput.pressSequentially('exit');
    await terminalInput.press('Enter');
});

test('project Command Prompt starts in the trusted project directory', { timeout: 90000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-project-shell-'));
    t.after(() => cleanupDirectory(workspaceDir));
    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    await page.getByRole('button', { name: 'Yes, I trust the authors' }).click();
    await page.getByText('Terminal', { exact: true }).waitFor();
    await page.keyboard.press('Control+Shift+P');
    t.after(async () => { if (!page.isClosed()) await page.screenshot({path: 'release-evidence/desktop/project-terminal.png'}); });
    const picker = page.locator('.quick-input-widget input');
    await picker.fill('>NEXCODE: New Command Prompt in Project');
    await page.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'New Command Prompt in Project' }).first().click();
    await page.getByRole('button', { name: 'Start shell', exact: true }).click({ timeout: 12000 });
    await page.locator('.xterm:visible').last().click();
    await page.waitForTimeout(1000);
    const cmd = page.locator('.xterm-helper-textarea').last();
    await cmd.focus();
    await cmd.pressSequentially('echo PROJECT_OK>profile-check.txt');
    await cmd.press('Enter');
    const proof = path.join(workspaceDir, 'profile-check.txt');
    try {
        await waitForPath(proof);
        // cmd.exe creates the redirected file before echo writes its contents.
        let output = '';
        for (let attempt = 0; attempt < 60 && !output; attempt++) {
            if (attempt) await page.waitForTimeout(50);
            output = (await readFile(proof, 'utf8')).trim();
        }
        assert.equal(output, 'PROJECT_OK');
    } finally {
        await cmd.pressSequentially('exit');
        await cmd.press('Enter');
    }
});

test('cancels a pending Ollama plan request', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-cancel-'));
    t.after(() => cleanupDirectory(workspaceDir));

    let requestReceived;
    const requestStarted = new Promise(resolve => {
        requestReceived = resolve;
    });
    const server = createServer((request, _response) => {
        request.resume();
        requestReceived();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    assert.equal(await page.getByLabel('Agent model', { exact: true }).inputValue(), '');
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Create a plan that can be cancelled.');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await requestStarted;
    await page.getByRole('button', { name: 'Cancel Plan', exact: true }).click();
    await page.getByText('Plan generation cancelled.', { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole('button', { name: 'Approve Plan', exact: true }).isEnabled(), false);
});

test('cancels a pending file-change request without leaving applicable edits', { timeout: 90_000 }, async t => {
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-agent-change-cancel-'));
    t.after(() => cleanupDirectory(workspaceDir));

    let fileChangeStarted;
    const fileChangeRequestStarted = new Promise(resolve => {
        fileChangeStarted = resolve;
    });
    let requestCount = 0;
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        response.setHeader('Content-Type', 'application/json');
        if (request.method === 'OPTIONS') {
            response.statusCode = 204;
            response.end();
            return;
        }
        if (request.method !== 'POST' || request.url !== '/api/chat') {
            response.statusCode = 404;
            response.end('{}');
            return;
        }
        let body = '';
        request.on('data', chunk => {
            body += chunk;
        });
        request.on('end', () => {
            requestCount++;
            if (requestCount === 1) {
                response.end(JSON.stringify({
                    message: { content: '1. Inspect the sample workspace.\n2. Propose a bounded change.\n3. Do not apply it.' }
                }));
                return;
            }
            fileChangeStarted();
        });
        request.resume();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const { page } = await openWorkbench(t, workspaceDir);
    await page.getByRole('button', { name: 'Open Folder' }).click();
    const trustPrompt = page.getByRole('button', { name: 'Yes, I trust the authors' });
    await trustPrompt.waitFor({ timeout: 30_000 });
    await trustPrompt.click();

    await page.getByText('View', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Agent', exact: true }).click();
    await page.getByRole('heading', { name: 'Agent Studio' }).waitFor({ timeout: 30_000 });
    await page.getByLabel('Agent endpoint').fill(`http://127.0.0.1:${address.port}`);
    assert.equal(await page.getByLabel('Agent model', { exact: true }).inputValue(), '');
    await page.getByLabel('Agent model', { exact: true }).fill('qwen2.5-coder:7b');
    await page.getByLabel('Agent task').fill('Propose a change that can be cancelled.');
    await page.getByRole('button', { name: 'Generate Plan', exact: true }).click();
    await page.getByText('Plan ready for review. Nothing was applied.', { exact: true }).waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Approve Plan', exact: true }).click();
    await page.getByRole('button', { name: 'Generate File Changes', exact: true }).click();
    await fileChangeRequestStarted;
    await page.getByRole('button', { name: 'Cancel File Changes', exact: true }).click();
    await page.getByText('File change generation cancelled.', { exact: true }).waitFor({ timeout: 30_000 });

    assert.equal(await page.locator('.nexcode-agent-change-preview').textContent(), 'No file change proposed.');
    assert.equal(await page.getByRole('button', { name: 'Apply Approved Changes', exact: true }).isEnabled(), false);
});


test('starts bundled Pyright from the command palette in a trusted workspace', {timeout: 110000}, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-python-'));
    t.after(() => cleanupDirectory(dir));
    await writeFile(path.join(dir,'example.py'), 'x: int = "wrong"\n');
    const {page} = await openWorkbench(t,dir);
    await page.getByRole('button',{name:'Open Folder'}).click();
    await page.getByRole('button',{name:'Yes, I trust the authors'}).click();
    await page.keyboard.press('Control+Shift+P');
    const input = page.locator('.quick-input-widget input');
    await input.fill('>NEXCODE: Start Language Server');
    await page.locator('.quick-input-list .monaco-list-row').filter({hasText:'Start Language Server'}).first().click();
    await page.locator('.quick-input-list .monaco-list-row').filter({hasText:'Pyright'}).first().click();
    await page.getByRole('button',{name:'Start',exact:true}).click();
    await page.getByText('Pyright is ready.',{exact:false}).first().waitFor({timeout:30000});
    await page.keyboard.press('Control+Shift+P');
    await runPaletteCommand(page,input,'NEXCODE: Stop Language Servers');
});

test('creates a valid Python launch configuration from the command palette', {timeout: 90000}, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-python-debug-'));
    t.after(() => cleanupDirectory(dir));
    const {page} = await openWorkbench(t,dir);
    await page.getByRole('button',{name:'Open Folder'}).click();
    await page.getByRole('button',{name:'Yes, I trust the authors'}).click();

    let confirmation;
    page.on('dialog', dialog => {
        confirmation = dialog.message();
        void dialog.accept();
    });
    await page.keyboard.press('Control+Shift+P');
    const input = page.locator('.quick-input-widget input');
    await runPaletteCommand(page,input,'NEXCODE: Create Python Launch Configuration');

    const launchPath = path.join(dir,'.theia','launch.json');
    await waitForPath(launchPath);
    assert.match(confirmation, /Create \.theia\/launch\.json for Python debugpy/);
    assert.deepEqual(JSON.parse(await readFile(launchPath,'utf8')), {
        version: '0.2.0',
        configurations: [{
            name: 'Python: active file',
            type: 'nexcode-python',
            request: 'launch',
            program: '${file}',
            cwd: '${workspaceFolder}',
            console: 'internalConsole',
            justMyCode: true,
            stopOnEntry: false
        }]
    });
});

test('creates a Node.js launch configuration for the bundled pwa-node adapter', {timeout: 90000}, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode-node-debug-'));
    t.after(() => cleanupDirectory(dir));
    const {page} = await openWorkbench(t,dir);
    await page.getByRole('button',{name:'Open Folder'}).click();
    await page.getByRole('button',{name:'Yes, I trust the authors'}).click();

    let confirmation;
    page.on('dialog', dialog => {
        confirmation = dialog.message();
        void dialog.accept();
    });
    await page.keyboard.press('Control+Shift+P');
    const input = page.locator('.quick-input-widget input');
    await runPaletteCommand(page,input,'NEXCODE: Create Node.js Launch Configuration');

    const launchPath = path.join(dir,'.theia','launch.json');
    await waitForPath(launchPath);
    assert.match(confirmation, /Create \.theia\/launch\.json for Node\.js/);
    assert.deepEqual(JSON.parse(await readFile(launchPath,'utf8')), {
        version: '0.2.0',
        configurations: [{
            name: 'Node.js: active file',
            type: 'pwa-node',
            request: 'launch',
            program: '${file}',
            cwd: '${workspaceFolder}',
            args: [],
            skipFiles: ['<node_internals>/**'],
            console: 'integratedTerminal'
        }]
    });
});

test('developer journey: undo, redo, save, search and review in one Git workspace', {timeout: 150_000}, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nexcode journey '));
    t.after(() => cleanupDirectory(dir));
    const file = path.join(dir, 'review notes.txt');
    const git = (...args) => execFileSync('git', args, {cwd: dir, encoding: 'utf8'});
    git('init', '-q', '-b', 'main');
    await writeFile(file, 'original');
    git('add', '.');
    git('-c', 'user.name=Desktop Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'seed');
    const {page, app} = await openWorkbench(t, dir);
    const win = await app.browserWindow(page);
    const capture = name => page.screenshot({path: 'release-evidence/desktop/journey-' + name + '.png'});
    const marker = 'NEXCODE_REVIEW_274';
    try {
        await page.getByRole('button', {name:'Open Folder'}).click();
        await page.getByRole('button', {name:'Yes, I trust the authors'}).click();
        await page.keyboard.press('Control+Shift+E');
        await page.getByText('review notes.txt', {exact:true}).first().dblclick();
        const editor = page.locator('.monaco-editor').first();
        const line = editor.locator('.view-line').first();
        await line.filter({hasText:'original'}).waitFor();
        await editor.click();
        await page.keyboard.press('Control+A');
        await page.keyboard.insertText(marker);
        await line.filter({hasText:marker}).waitFor();
        await page.keyboard.press('Control+Z');
        await line.filter({hasText:'original'}).waitFor();
        await page.keyboard.press('Control+Y');
        await line.filter({hasText:marker}).waitFor();
        await page.keyboard.press('Control+S');
        for (let i=0; i<100 && (await readFile(file,'utf8')).trim() !== marker; i++)
            await new Promise(resolve => setTimeout(resolve,100));
        assert.equal((await readFile(file,'utf8')).trim(),marker);
        assert.match(git('diff','--','review notes.txt'), /\+NEXCODE_REVIEW_274/);
        await win.evaluate(w => w.setSize(1024,768));
        await page.keyboard.press('Control+Shift+F');
        const search = page.locator('#search-input-field');
        await enterWorkspaceQuery(search, marker);
        const resultFile = page.locator('.result-head .file-name').filter({ hasText: /^review notes\.txt$/ });
        await resultFile.waitFor({ timeout: 30000 });
        const fileRow = resultFile.locator('xpath=ancestor::*[@role="treeitem"][1]');
        if (await fileRow.count() && await fileRow.getAttribute('aria-expanded') === 'false') {
            await fileRow.locator('.theia-ExpansionToggle').click();
        }
        const hit = page.locator('.resultLine[title="NEXCODE_REVIEW_274"]');
        await hit.waitFor({timeout:20000});
        await capture('search');
        await hit.dblclick();
        await page.getByText('View',{exact:true}).click();
        await page.getByRole('menuitem',{name:'Git',exact:true}).click();
        const panel = page.locator('.nexcode-git-content');
        const pointer = async (target, hoverShot) => {
            await target.waitFor({state:'visible'});
            await target.scrollIntoViewIfNeeded();
            const r = await target.boundingBox();
            assert.ok(r && r.width > 0 && r.height > 0);
            const x = r.x + r.width / 2, y = r.y + r.height / 2;
            await page.mouse.move(x, y, {steps: 14});
            await page.evaluate(() => new Promise(resolve =>
                requestAnimationFrame(() => requestAnimationFrame(resolve))));
            assert.ok(await target.evaluate((el,p) => el.matches(':hover') &&
                el.contains(document.elementFromPoint(p.x,p.y)), {x,y}), 'Pointer intercepted: ' + await target.innerText());
            if (hoverShot) await capture(hoverShot);
            await page.mouse.down();
            await page.mouse.up();
        };
        const measures = [];
        const measure = async (root, size) => {
            const report = await root.evaluate(el => {
                const controls = [...el.querySelectorAll('button, input, select, summary')].filter(n => n.getClientRects().length);
                const canvas = document.createElement('canvas').getContext('2d');
                const placeholders = [...el.querySelectorAll('input[placeholder]')].filter(n => n.clientWidth && !n.value)
                    .map(n => {
                        const css = getComputedStyle(n);
                        canvas.font = css.font;
                        return {text:n.placeholder, fits:canvas.measureText(n.placeholder).width <=
                            n.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)};
                    });
                return {placeholders, width: el.clientWidth, overflow: el.scrollWidth - el.clientWidth,
                    controls: controls.map(n => {
                        const css = getComputedStyle(n);
                        return {name:n.getAttribute('aria-label') || n.innerText, font:css.fontFamily,
                            px:parseFloat(css.fontSize), height:n.getBoundingClientRect().height,
                            clipped:n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1};
                    })};
            });
            measures.push({size,...report});
            await writeFile('release-evidence/desktop/pointer-layout.json', JSON.stringify(measures,null,2));
            assert.ok(report.overflow <= 1, 'Horizontal overflow');
            for (const field of report.placeholders) assert.ok(field.fits, 'Placeholder clipped: ' + field.text);
            for (const c of report.controls) {
                assert.ok(c.px >= 12, 'Small font on ' + c.name);
                assert.ok(!c.clipped, 'Clipped content on ' + c.name);
            }
        };
        await panel.getByRole('button',{name:'Review unstaged diff for review notes.txt',exact:true}).waitFor({state:'visible'});
        await pointer(panel.locator('summary'), 'hover-branches');
        await panel.getByLabel('New Git branch').waitFor();
        await measure(panel, '1024 branches');
        await capture('branches');
        await pointer(panel.locator('summary'));
        await panel.getByLabel('New Git branch').waitFor({state:'hidden'});
        await pointer(panel.getByRole('button',{name:'Review unstaged diff for review notes.txt',exact:true}), 'hover-file');
        assert.equal(await page.getByRole('button',{name:'Review unstaged diff for review notes.txt',exact:true}).getAttribute('aria-pressed'), 'true');
        await page.getByText('Reviewed unstaged diff for review notes.txt.',{exact:true}).waitFor();
        assert.equal(await panel.getByRole('button',{name:'Resolve with Current Branch'}).count(),0);
        const hunk = panel.locator('.nexcode-git-hunk').first();
        await hunk.waitFor();
        assert.ok(await hunk.evaluate(el => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
        }), 'Diff hunk outside visible sidebar');
        assert.ok(await panel.locator('.nexcode-git-result').evaluate((pre, text) => {
            const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
            const box = pre.getBoundingClientRect();
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const at = node.data.indexOf(text);
                if (at < 0) continue;
                const range = document.createRange();
                range.setStart(node, at);
                range.setEnd(node, at + text.length);
                const r = range.getBoundingClientRect();
                return r.top >= box.top && r.bottom <= box.bottom;
            }
            return false;
        }, '+' + marker), 'New code must be visible without manual scrolling');
        await capture('git');
        await pointer(hunk);
        await page.getByText('Opened review notes.txt in the editor.',{exact:true}).waitFor();
        for (const [width,height] of [[1024,768],[1280,850],[1920,1080]]) {
            await win.evaluate((w,size) => w.setSize(...size), [width,height]);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            await measure(panel, width + ' Git');
            await pointer(page.getByRole('button',{name:'Project Pulse',exact:true}));
            const pulse = page.getByRole('dialog',{name:'Project Pulse'});
            await pointer(pulse.getByRole('button',{name:'Check Git'}));
            await pulse.getByText('main · 1 changed · 0 conflicts',{exact:true}).waitFor();
            await pulse.getByText('1 open · 0 unsaved',{exact:true}).waitFor();
            await measure(pulse, width + ' Pulse');
            await capture('pulse-' + width);
            if (width === 1280) await pointer(pulse.getByRole('button',{name:'Close',exact:true}));
            else await page.keyboard.press('Escape');
            await pulse.waitFor({state:'detached'});
        }
        assert.equal(git('diff','--cached','--name-only'),'');
    } catch (error) {
        await capture('failure').catch(() => {});
        throw error;
    }
});

test('recover a selected encrypted draft after abrupt desktop exit and missing primary copy', {timeout: 180000}, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-recovery-project-'));
    const config = await mkdtemp(path.join(os.tmpdir(), 'nx-recovery-config-'));
    const file = path.join(dir,'draft.txt');
    const marker = 'RECOVER_AFTER_EXIT_207';
    const password = 'isolated test passphrase';
    await writeFile(file, 'original');
    const open = async page => {
        await page.getByRole('button',{name:'Open Folder'}).click();
        const restricted = page.getByRole('button',{name:"No, I don't trust the authors"});
        const entry = page.getByText('draft.txt',{exact:true}).first();
        await restricted.or(entry).first().waitFor({timeout:30000});
        if (await restricted.isVisible()) await restricted.click();
        await page.keyboard.press('Control+Shift+E');
        await page.getByText('draft.txt',{exact:true}).first().waitFor();
    };
    const dialog = async page => {
        await page.keyboard.press('Control+Shift+P');
        await runPaletteCommand(page,page.locator('.quick-input-widget input'),'Encrypted Draft Recovery');
        const panel = page.locator('dialog.nx-recovery');
        await panel.getByLabel('Recovery passphrase').fill(password);
        return panel;
    };
    const first = await openWorkbench(t,dir,config);
    await open(first.page);
    await first.page.getByText('draft.txt',{exact:true}).first().dblclick();
    const editor = first.page.locator('.monaco-editor').first();
    await editor.click();
    const panel = await dialog(first.page);
    await panel.getByText('Enable auto',{exact:true}).click();
    await panel.getByText(/Automatic recovery enabled/).waitFor();
    await panel.getByText('Close',{exact:true}).click();
    await editor.click();
    await first.page.keyboard.press('Control+A');
    await first.page.keyboard.insertText(marker);
    await editor.locator('.view-line').filter({hasText:marker}).first().waitFor();
    let slot;
    for (let i=0; i<100; i++) {
        const name = (await readdir(config,{recursive:true})).find(n => /nexcode-drafts-.*-auto\.enc\.[0-7]$/.test(n));
        if (name) {
            const bytes = await readFile(path.join(config,name),'utf8');
            assert.ok(!bytes.includes(marker));
            if (bytes.endsWith('}')) { slot = path.join(config,name); break; }
        }
        await new Promise(resolve => setTimeout(resolve,150));
    }
    assert.ok(slot,'Automatic encrypted history was not persisted');
    // Only the isolated fixture process is terminated. No application shutdown hooks run.
    const child = first.app.process();
    const exited = new Promise(resolve => child.once('exit',resolve));
    assert.ok(child.pid && child.exitCode === null && child.signalCode === null);
    if (process.platform === 'win32') {
        // Include only this fixture's subprocesses. A surviving Theia backend can
        // keep inherited Playwright pipes and the old config directory open.
        execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{timeout:15000, windowsHide:true});
    } else assert.ok(child.kill('SIGKILL'));
    await exited;
    assert.equal(await readFile(file,'utf8'),'original');
    console.log('Recovery fixture closed after writing encrypted history');
    const second = await openWorkbench(t,dir,config,true);
    try {
        // With no bootstrap file passed as a workspace, Theia may reopen the
        // previous folder directly. Accept either launch state, never a different project.
        const page = second.page;
        const welcome = page.getByRole('button',{name:'Create Project',exact:true});
        const trust = page.getByRole('button',{name:"No, I don't trust the authors"});
        const title = page.locator('#theia-custom-title').filter({hasText:path.basename(dir)});
        await welcome.or(trust).or(title).first().waitFor({timeout:60000});
        if (await welcome.isVisible()) await open(page);
        else {
            const draft = page.getByText('draft.txt',{exact:true}).first();
            await trust.or(draft).first().waitFor({timeout:30000});
            if (await trust.isVisible()) await trust.click();
            await page.keyboard.press('Control+Shift+E');
            await draft.waitFor();
        }
        await title.waitFor({timeout:30000});
        const recovery = await dialog(second.page);
        await recovery.getByText('Recover auto',{exact:true}).click();
        const text = recovery.getByLabel('Recovered text');
        await text.waitFor();
        assert.equal(await text.inputValue(),marker);
        // Simulate loss of only the latest copy inside this temporary config.
        await rm(slot.slice(0,-2));
        await recovery.getByLabel('Recovery passphrase').fill(password);
        await recovery.getByText('History',{exact:true}).click();
        await recovery.getByText('Cancel history',{exact:true}).click();
        await recovery.getByText('Cancelled.',{exact:true}).waitFor();
        await recovery.getByLabel('Recovery passphrase').fill(password);
        await recovery.getByText('History',{exact:true}).click();
        await recovery.getByText('Open history version',{exact:true}).click();
        await text.waitFor();
        assert.equal(await text.inputValue(),marker);
        await second.page.screenshot({path:'release-evidence/desktop/recovery-after-exit.png'});
        await recovery.getByText('Restore selected file',{exact:true}).click();
        await second.page.locator('.monaco-editor .view-line').filter({hasText:marker}).first().waitFor();
        assert.equal(await readFile(file,'utf8'),'original');
    } catch (error) {
        await second.page.screenshot({path:'release-evidence/desktop/recovery-error.png'}).catch(() => {});
        throw error;
    }
    // Close the disposable process without a Save As prompt on the recovered tab.
    const reopened = second.app.process();
    const closed = new Promise(resolve => reopened.once('exit', resolve));
    await second.app.evaluate(({app}) => { setTimeout(() => app.exit(0), 200); });
    await closed;
    t.after(async () => { await cleanupDirectory(dir); await cleanupDirectory(config); });
});

test('workspace tools reveal and focus views after restoring a project layout', { timeout: 180000 }, async t => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nx-studios-'));
    t.after(() => cleanupDirectory(dir));
    const { page } = await openWorkbench(t, dir);
    await page.getByRole('button', { name: 'Open Folder', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, I trust the authors' }).click();
    const launch = async (name, id) => {
        await page.getByRole('button', { name: 'Workspace tools', exact: true }).click();
        await page.locator('dialog.nx-studios').getByRole('button', { name, exact: true }).click();
        const view = page.locator('[id="nexcode.' + id + '"]');
        await view.waitFor({ state: 'visible', timeout: 12000 });
        await page.waitForFunction(key => document.getElementById('nexcode.' + key)?.contains(document.activeElement),
            id, {timeout: 8000});
    };
    const scoped = [['Parallel Reality', 'parallel'], ['API', 'api'], ['Database', 'database'],
        ['Deployment', 'deployment'], ['Design', 'design']];
    for (const [name, id] of scoped) await launch(name, id);
    const gitShortcut = page.getByRole('button', {name:'Open Git studio', exact:true});
    for (let attempt = 0; attempt < 2; attempt++) {
        await gitShortcut.click();
        await page.waitForFunction(() => document.getElementById('nexcode.git')?.contains(document.activeElement), undefined, {timeout:8000});
    }
    await launch('Appearance', 'settings');
    await page.reload({ timeout: 45000 });
    const trust = page.getByRole('button', { name: 'Yes, I trust the authors' });
    const tools = page.getByRole('button', { name: 'Workspace tools', exact: true });
    await tools.or(trust).first().waitFor({ timeout: 45000 });
    if (await trust.isVisible()) await trust.click();
    for (const [name, id] of scoped) await launch(name, id);
    await launch('Permissions', 'permissions');
    await launch('Permissions', 'permissions');
    await mkdir('release-evidence/desktop', {recursive:true});
    await page.screenshot({path:'release-evidence/desktop/tools-after-reload.png'});
});
