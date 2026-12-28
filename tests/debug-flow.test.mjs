import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeAdapters } from '../nexcode/lib/node/native-debug.js';
import { pythonDebug } from '../nexcode/lib/node/python-debug.js';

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
