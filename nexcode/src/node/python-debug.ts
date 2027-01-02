import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DebugAdapterContribution } from '@theia/debug/lib/common/debug-model';
import { localLaunch, requireLocalLaunch } from './native-debug';
import { findExecutable } from './executable';
import { createPythonLaunchFile } from '../common/python-debug-config';

const execFileAsync = promisify(execFile);
type PythonRunner = (file: string, args: string[], options: {
    timeout: number;
    windowsHide: boolean;
    maxBuffer: number;
}) => Promise<unknown>;

const runPython: PythonRunner = (file, args, options) => execFileAsync(file, args, options).then(() => undefined);

export async function verifyDebugpy(executable: string, run: PythonRunner = runPython): Promise<void> {
    try {
        await run(executable, ['-I', '-c', 'import debugpy'], {
            timeout: 5000,
            windowsHide: true,
            maxBuffer: 16 * 1024
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const missingPackage = /No module named ['"]debugpy['"]/.test(detail);
        if (missingPackage) {
            throw new Error(`${executable} cannot import debugpy. `
                + 'Install debugpy into this interpreter and restart NEXCODE.');
        }
        throw new Error(`Could not load debugpy with ${executable}: ${detail}. `
            + 'Install debugpy into this interpreter and restart NEXCODE.');
    }
}

/** Use Theia's standard DAP UI. Adapter resolution is independent of launch.json. */
export function createPythonDebugAdapter(
    verify: (executable: string) => Promise<void> = verifyDebugpy
): DebugAdapterContribution {
    return {
        type: 'nexcode-python',
        label: 'NEXCODE Python (debugpy)',
        languages: ['python'],
        provideDebugConfigurations: () => createPythonLaunchFile().configurations,
        resolveDebugConfiguration: localLaunch,
        resolveDebugConfigurationWithSubstitutedVariables: localLaunch,
        provideDebugAdapterExecutable(config) {
            requireLocalLaunch(config);
            const command = process.platform === 'win32' ? 'python' : 'python3';
            const executable = findExecutable(command);
            if (!executable) {
                throw new Error(`Python debugging requires ${command}${process.platform === 'win32' ? '.exe' : ''} on PATH. `
                    + 'Install Python and debugpy, then restart NEXCODE.');
            }
            return verify(executable).then(() => ({ command: executable, args: ['-I', '-m', 'debugpy.adapter'] }));
        }
    };
}

export const pythonDebug = createPythonDebugAdapter();
