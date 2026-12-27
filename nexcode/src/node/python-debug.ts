import type { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';
import type { DebugConfiguration } from '@theia/debug/lib/common/debug-configuration';

/** Use Theia's standard DAP UI. Adapter resolution is independent of launch.json. */
export const pythonDebug: DebugAdapterContribution = {
    type: 'nexcode-python',
    label: 'NEXCODE Python (debugpy)',
    languages: ['python'],
    provideDebugConfigurations: () => [{
        name: 'Python: active file', type: 'nexcode-python', request: 'launch',
        program: '${file}', cwd: '${workspaceFolder}', console: 'internalConsole',
        justMyCode: true, stopOnEntry: false
    }],
    provideDebugAdapterExecutable(config: DebugConfiguration) {
        if (config.request !== 'launch') throw new Error('Only local Python launch is supported.');
        return { command: process.platform === 'win32' ? 'python' : 'python3', args: ['-I', '-m', 'debugpy.adapter'] };
    }
};
