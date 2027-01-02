export interface PythonDebugLaunchConfiguration {
    name: string;
    type: 'nexcode-python';
    request: 'launch';
    program: string;
    cwd: string;
    console: 'internalConsole';
    justMyCode: boolean;
    stopOnEntry: boolean;
}

export interface PythonLaunchFile {
    version: '0.2.0';
    configurations: PythonDebugLaunchConfiguration[];
}

export function createPythonLaunchFile(): PythonLaunchFile {
    return {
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
    };
}
