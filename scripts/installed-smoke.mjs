import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const executablePath = process.argv[2];
assert.ok(executablePath && path.isAbsolute(executablePath), 'Supply the installed executable path');
const profile = await mkdtemp(path.join(os.tmpdir(), 'nexcode-installed-profile-'));
let app;
try {
    app = await electron.launch({ executablePath, args: ['--user-data-dir='+profile], timeout:60000 });
    const page = await app.firstWindow();
    await page.getByRole('button', {name:'Create Project'}).waitFor({timeout:60000});
    await page.getByRole('button', {name:'Open Folder'}).waitFor({timeout:30000});
    await mkdir('release-evidence/desktop', {recursive:true});
    await page.screenshot({path:'release-evidence/desktop/installed-welcome.png'});
    console.log('Installed application welcome screen passed.');
} finally {
    if (app) await app.close();
    await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:500});
}
