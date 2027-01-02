import type { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';
import type { DebugConfiguration } from '@theia/debug/lib/common/debug-configuration';
import { findExecutable } from './executable';

// Theia runs preLaunchTask and checks for debugServer before asking for an executable.
// Its resolver registry catches thrown errors and retains the original configuration.
// Return an inert request instead so the executable hook can report the rejection.
export function localLaunch(config: DebugConfiguration): DebugConfiguration {
    if (config.request === 'launch' && !('debugServer' in config)) return config;
    return { name: config.name, type: config.type, request: 'unsupported-local-request' };
}

export function requireLocalLaunch(config: DebugConfiguration): void {
    if (config.request !== 'launch' || 'debugServer' in config) {
        throw new Error('Only local launch is supported. Use request "launch" and remove debugServer.');
    }
}

// Both adapters speak DAP on stdin/stdout. Never take the adapter executable from launch.json.
function adapter(type: string, label: string, languages: string[], command: string, program: string): DebugAdapterContribution {
    return {
        type, label, languages,
        provideDebugConfigurations: () => [{
            name: label, type, request: 'launch', program, cwd: '${workspaceFolder}', args: []
        }],
        resolveDebugConfiguration: localLaunch,
        resolveDebugConfigurationWithSubstitutedVariables: localLaunch,
        provideDebugAdapterExecutable(config) {
            requireLocalLaunch(config);
            const executable = findExecutable(command);
            if (!executable) {
                throw new Error(`${label} requires ${command}${process.platform === 'win32' ? '.exe' : ''} on PATH. `
                    + 'Install the debugger adapter and restart NEXCODE.');
            }
            return { command: executable, args: command === 'gdb' ? ['-nx', '-i=dap'] : [] };
        }
    };
}

export const nativeAdapters = [
    adapter('nexcode-lldb', 'LLDB: compiled binary', ['c', 'cpp', 'rust'], 'lldb-dap',
        process.platform === 'win32' ? '${workspaceFolder}/main.exe' : '${workspaceFolder}/main'),
    adapter('nexcode-gdb', 'GDB: compiled binary', ['c', 'cpp', 'rust'], 'gdb',
        process.platform === 'win32' ? '${workspaceFolder}/main.exe' : '${workspaceFolder}/main')
];
