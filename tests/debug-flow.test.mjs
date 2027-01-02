import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeAdapters } from '../nexcode/lib/node/native-debug.js';
import { pythonDebug } from '../nexcode/lib/node/python-debug.js';
import { createPythonLaunchFile } from '../nexcode/lib/common/python-debug-config.js';
import { createNodeLaunchFile } from '../nexcode/lib/common/node-debug-config.js';

test('generated Python launch file and debugger defaults stay identical', () => {
    const launchFile = createPythonLaunchFile();
    assert.deepEqual(pythonDebug.provideDebugConfigurations(), launchFile.configurations);
    assert.deepEqual(launchFile, {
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

test('generated Node launch file targets the bundled pwa-node debugger safely', () => {
    assert.deepEqual(createNodeLaunchFile(), {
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

for (const adapter of [pythonDebug, ...nativeAdapters]) {
    test(`${adapter.type} refuses unsupported sessions before pre-launch tasks and adapter selection`, () => {
        const [defaults] = adapter.provideDebugConfigurations();
        const launch = Object.freeze({ ...defaults, preLaunchTask: 'build', args: ['sample'], __restart: true });
        for (const resolve of [adapter.resolveDebugConfiguration, adapter.resolveDebugConfigurationWithSubstitutedVariables]) {
            assert.deepEqual(resolve(launch), launch);
            for (const override of [{ request: 'attach' }, { debugServer: 5678 }, { debugServer: null }]) {
                const input = Object.freeze({ ...launch, ...override });
                const rejected = resolve(input);
                assert.equal('debugServer' in rejected, false);
                assert.equal('preLaunchTask' in rejected, false);
                assert.equal(rejected.type, adapter.type);
                assert.throws(() => adapter.provideDebugAdapterExecutable(rejected), /Only local launch/);
                assert.throws(() => adapter.provideDebugAdapterExecutable(input), /Only local launch/);
            }
        }
    });
}
