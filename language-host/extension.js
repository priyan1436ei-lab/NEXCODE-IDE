'use strict';
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const { LanguageClient, State, TransportKind } = require('vscode-languageclient/node');

const servers = [
    ['Pyright', ['python']],
    ['clangd', ['c','cpp','objective-c','objective-cpp'], 'clangd'],
    ['Rust Analyzer', ['rust'], 'rust-analyzer'],
    ['Go', ['go'], 'gopls'],
    ['Java', ['java'], 'jdtls'],
    ['Lua', ['lua'], 'lua-language-server'],
    ['Zig', ['zig'], 'zls'],
    ['Swift', ['swift'], 'sourcekit-lsp'],
    ['Ruby', ['ruby'], 'ruby-lsp'],
    ['Kotlin', ['kotlin'], 'kotlin-language-server'],
    ['C#', ['csharp'], 'csharp-ls'],
    ['TypeScript and JavaScript', ['typescript','typescriptreact','javascript','javascriptreact']]
];
const { ServerPool } = require('./lifecycle');
const pool = new ServerPool();
let statusBarItem;
const serverStates = new Map();
function refreshStatus() {
    if (!statusBarItem) return;
    const active = [...pool.clients.keys()];
    const stopped = active.filter(label => serverStates.get(label) === State.Stopped);
    const starting = active.filter(label => serverStates.get(label) === State.Starting);
    statusBarItem.text = stopped.length
        ? `$(warning) ${stopped.length} language server${stopped.length === 1 ? '' : 's'} stopped`
        : starting.length
            ? `$(sync~spin) ${starting.length} language server${starting.length === 1 ? '' : 's'} starting`
            : active.length
                ? `$(symbol-method) ${active.length} language server${active.length === 1 ? '' : 's'}`
                : '$(symbol-method) Language servers';
    statusBarItem.tooltip = active.length
        ? active.map(label => `${label}: ${serverStates.get(label) === State.Stopped ? 'stopped'
            : serverStates.get(label) === State.Starting ? 'starting' : 'running'}`).join('\n')
        : 'Start a language server';
    statusBarItem.command = active.length ? 'nexcode.lsp.restart' : 'nexcode.lsp.start';
    statusBarItem.show();
}
function executable(name) {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        if (!path.isAbsolute(dir)) continue;
        const candidate = path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
        try {
            fs.accessSync(candidate, fs.constants.X_OK);
            if (fs.statSync(candidate).isFile()) return candidate;
        } catch { /* Continue to the next absolute PATH entry. */ }
    }
    throw new Error('Install ' + name + ' on PATH before starting this server.');
}
const stop = async () => {
    try {
        await pool.stop();
    } finally {
        serverStates.clear();
        refreshStatus();
    }
};
const restart = async context => {
    await stop();
    return start(context);
};
async function start(context) {
    const epoch = pool.generation;
    const folders = vscode.workspace.workspaceFolders;
    if (!vscode.workspace.isTrusted || !folders?.length || folders.some(f => f.uri.scheme !== 'file'))
        throw new Error('Open a trusted local workspace first.');
    const picked = await vscode.window.showQuickPick(servers.map(([label,ids],i) =>
        ({label,description:ids.join(', '),i})), {placeHolder:'Choose a language server'});
    if (!picked || epoch !== pool.generation) return;
    const [label, ids, command, args = []] = servers[picked.i];
    const options = command ? {command:executable(command),args} :
        ids[0] === 'python' ?
            {module:context.asAbsolutePath('pyright/langserver.index.js'),transport:TransportKind.stdio} :
            {command:process.execPath,args:[
                context.asAbsolutePath('typescript-language-server/lib/cli.mjs'),'--stdio'
            ]};
    const target = command ? options.command :
        ids[0] === 'python' ? 'bundled Pyright' : 'bundled TypeScript/JavaScript server';
    const answer = await vscode.window.showWarningMessage('Start ' + target +
        '? The server can read this workspace and run local tools.', {modal:true}, 'Start');
    if (answer !== 'Start' || epoch !== pool.generation || !vscode.workspace.isTrusted) return;
    try {
        const ready = await pool.start(label, epoch, () => {
            const client = new LanguageClient('nexcode.' + ids[0], label, options, {
                documentSelector:ids.map(language => ({scheme:'file',language})),
                diagnosticCollectionName:'nexcode.' + ids[0],
                ...(ids[0] === 'typescript' ? {
                    initializationOptions:{tsserver:{path:context.asAbsolutePath('typescript/lib/tsserver.js')}}
                } : {})
            });
            client.onDidChangeState(({newState}) => {
                if (!pool.clients.has(label)) return;
                serverStates.set(label,newState);
                refreshStatus();
            });
            return client;
        });
        if (ready) serverStates.set(label,State.Running);
        refreshStatus();
        if (ready) void vscode.window.showInformationMessage(label + ' is ready.');
    } catch (error) {
        refreshStatus();
        throw error;
    }
}
exports.activate = context => {
    const run = fn => () => fn().catch(e => vscode.window.showErrorMessage(String(e)));
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
    refreshStatus();
    context.subscriptions.push(statusBarItem);
    if (vscode.workspace.onDidChangeWorkspaceTrust) {
        context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceTrust(trusted => {
            if (!trusted) void run(stop)();
        }));
    }
    context.subscriptions.push(
        vscode.commands.registerCommand('nexcode.lsp.start', run(() => start(context))),
        vscode.commands.registerCommand('nexcode.lsp.restart', run(() => restart(context))),
        vscode.commands.registerCommand('nexcode.lsp.stop', run(stop)),
        vscode.workspace.onDidChangeWorkspaceFolders(run(stop))
    );
};
exports.deactivate = stop;
