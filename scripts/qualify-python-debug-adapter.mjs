import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pythonDebug } from '../nexcode/lib/node/python-debug.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [configuration] = pythonDebug.provideDebugConfigurations();
const adapter = await pythonDebug.provideDebugAdapterExecutable(configuration);
assert.deepEqual(adapter.args, ['-I', '-m', 'debugpy.adapter']);

const smoke = spawnSync(adapter.command, [path.join(root, 'scripts', 'qualify-debugpy.py')], {
    cwd: root,
    stdio: 'inherit',
    timeout: 60_000,
    windowsHide: true
});
if (smoke.error) {
    throw smoke.error;
}
if (smoke.status !== 0) {
    throw new Error(`Python DAP smoke failed with exit status ${smoke.status ?? smoke.signal}.`);
}
console.log(`PASS: NEXCODE resolved ${adapter.command} and debugpy completed the DAP smoke.`);
