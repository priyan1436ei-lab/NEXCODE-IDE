export interface NodeDebugLaunchConfiguration {
    name: string;
    type: 'pwa-node';
    request: 'launch';
    program: string;
    cwd: string;
    args: string[];
    skipFiles: string[];
    console: 'integratedTerminal';
}

export interface NodeLaunchFile {
    version: '0.2.0';
    configurations: NodeDebugLaunchConfiguration[];
}

export function createNodeLaunchFile(): NodeLaunchFile {
    return {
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
    };
}
