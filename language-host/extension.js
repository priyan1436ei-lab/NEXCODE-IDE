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
const { ServerPool } = require('./lifecycle');
const pool = new ServerPool();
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
const stop = () => pool.stop();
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
        {module:context.asAbsolutePath('pyright/langserver.index.js'),transport:TransportKind.stdio};
    const answer = await vscode.window.showWarningMessage('Start ' + (options.command || 'bundled Pyright') +
        '? The server can read this workspace and run local tools.', {modal:true}, 'Start');
    if (answer !== 'Start' || epoch !== pool.generation || !vscode.workspace.isTrusted) return;
    const ready = await pool.start(label, epoch, () => new LanguageClient('nexcode.' + ids[0], label, options, {
        documentSelector:ids.map(language => ({scheme:'file',language})),
        diagnosticCollectionName:'nexcode.' + ids[0]
    }));
    if (ready) void vscode.window.showInformationMessage(label + ' is ready.');
}
exports.activate = context => {
    const run = fn => () => fn().catch(e => vscode.window.showErrorMessage(String(e)));
    if (vscode.workspace.onDidChangeWorkspaceTrust) {
        context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceTrust(trusted => {
            if (!trusted) void run(stop)();
        }));
    }
    context.subscriptions.push(
        vscode.commands.registerCommand('nexcode.lsp.start', run(() => start(context))),
        vscode.commands.registerCommand('nexcode.lsp.stop', run(stop)),
        vscode.workspace.onDidChangeWorkspaceFolders(run(stop))
    );
};
exports.deactivate = stop;
