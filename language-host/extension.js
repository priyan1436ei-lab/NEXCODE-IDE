'use strict';
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const { LanguageClient, TransportKind } = require('vscode-languageclient/node');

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
    ['TypeScript and JavaScript', ['typescript','typescriptreact','javascript','javascriptreact'], 'typescript-language-server', ['--stdio']]
];
const clients = new Map();
let generation = 0;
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
async function stop() {
    generation++;
    const active = [...clients.values()];
    clients.clear();
    await Promise.all(active.map(client => client.dispose()));
}
async function start(context) {
    const epoch = generation;
    const folders = vscode.workspace.workspaceFolders;
    if (!vscode.workspace.isTrusted || !folders?.length || folders.some(f => f.uri.scheme !== 'file'))
        throw new Error('Open a trusted local workspace first.');
    const picked = await vscode.window.showQuickPick(servers.map(([label,ids],i) =>
        ({label,description:ids.join(', '),i})), {placeHolder:'Choose a language server'});
    if (!picked || epoch !== generation) return;
    const [label, ids, command, args = []] = servers[picked.i];
    const options = command ? {command:executable(command),args} :
        {module:context.asAbsolutePath('pyright/langserver.index.js'),transport:TransportKind.stdio};
    const answer = await vscode.window.showWarningMessage('Start ' + (options.command || 'bundled Pyright') +
        '? The server can read this workspace and run local tools.', {modal:true}, 'Start');
    if (answer !== 'Start' || epoch !== generation || !vscode.workspace.isTrusted) return;
    if (clients.has(label)) throw new Error(label + ' already started. Stop language servers before restarting.');
    const client = new LanguageClient('nexcode.' + ids[0], label, options, {
        documentSelector:ids.map(language => ({scheme:'file',language})),
        diagnosticCollectionName:'nexcode.' + ids[0]
    });
    clients.set(label,client);
    try {
        await client.start();
        if (epoch === generation) void vscode.window.showInformationMessage(label + ' is ready.');
    } catch (error) {
        if (clients.get(label) === client) clients.delete(label);
        await client.dispose();
        throw error;
    }
}
exports.activate = context => {
    const run = fn => () => fn().catch(e => vscode.window.showErrorMessage(String(e)));
    context.subscriptions.push(
        vscode.commands.registerCommand('nexcode.lsp.start', run(() => start(context))),
        vscode.commands.registerCommand('nexcode.lsp.stop', run(stop)),
        vscode.workspace.onDidChangeWorkspaceFolders(run(stop))
    );
};
exports.deactivate = stop;
