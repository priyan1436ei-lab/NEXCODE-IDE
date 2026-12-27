import type { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';

// Both adapters speak DAP on stdin/stdout. Never take the adapter executable from launch.json.
function adapter(type: string, label: string, languages: string[], command: string, program: string): DebugAdapterContribution {
    return {
        type, label, languages,
        provideDebugConfigurations: () => [{
            name: label, type, request: 'launch', program, cwd: '${workspaceFolder}', args: []
        }],
        provideDebugAdapterExecutable(config) {
            if (config.request !== 'launch') throw new Error('Only local launch is supported.');
            return { command, args: command === 'gdb' ? ['-nx', '-i=dap'] : [] };
        }
    };
}

export const nativeAdapters = [
    adapter('nexcode-lldb', 'LLDB: compiled binary', ['c', 'cpp', 'rust'], 'lldb-dap',
        process.platform === 'win32' ? '${workspaceFolder}/main.exe' : '${workspaceFolder}/main'),
    adapter('nexcode-gdb', 'GDB: compiled binary', ['c', 'cpp', 'rust'], 'gdb',
        process.platform === 'win32' ? '${workspaceFolder}/main.exe' : '${workspaceFolder}/main')
];
