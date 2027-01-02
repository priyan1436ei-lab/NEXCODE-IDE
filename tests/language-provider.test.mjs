import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialLanguageSupport } from '../nexcode/lib/browser/language-support.js';
import { providerCapabilities } from '../nexcode/lib/browser/provider-capabilities.js';

test('publishes an explicit initial language support matrix', () => {
    const python = initialLanguageSupport.find(entry => entry.language === 'Python');
    const typescript = initialLanguageSupport.find(entry => entry.language === 'TypeScript');
    const javascript = initialLanguageSupport.find(entry => entry.language === 'JavaScript');
    assert.deepEqual(python?.extensions, ['.py']);
    assert.equal(python?.lsp, 'experimental');
    assert.equal(python?.dap, 'experimental');
    assert.deepEqual(typescript?.extensions, ['.ts', '.tsx']);
    assert.equal(typescript?.lsp, 'experimental');
    assert.equal(typescript?.dap, 'planned');
    assert.equal(javascript?.lsp, 'experimental');
});

test('starts and disposes bundled language servers through the language-host extension', async () => {
    const require = createRequire(import.meta.url);
    const Module = require('node:module');
    const extensionPath = path.resolve(fileURLToPath(new URL('../language-host/extension.js', import.meta.url)));
    const staged = path.join(path.dirname(extensionPath), 'staged-server');
    const commands = new Map();
    const errors = [];
    const warnings = [];
    const clients = [];
    const disposable = { dispose() {} };
    const statusBarItem = { show() { this.visible = true; }, dispose() {} };
    let selectedServer = 'TypeScript and JavaScript';
    const vscode = {
        StatusBarAlignment: { Left: 1 },
        workspace: {
            workspaceFolders: [{ uri: { scheme: 'file' } }],
            isTrusted: true,
            onDidChangeWorkspaceTrust: () => disposable,
            onDidChangeWorkspaceFolders: () => disposable
        },
        commands: {
            registerCommand: (name, callback) => {
                commands.set(name, callback);
                return disposable;
            }
        },
        window: {
            createStatusBarItem: () => statusBarItem,
            showQuickPick: async items => items.find(item => item.label === selectedServer),
            showWarningMessage: async message => {
                warnings.push(message);
                return 'Start';
            },
            showInformationMessage: async () => {},
            showErrorMessage: async message => errors.push(message)
        }
    };
    class FakeLanguageClient {
        constructor(id, name, serverOptions, clientOptions) {
            Object.assign(this, { id, name, serverOptions, clientOptions });
            clients.push(this);
        }
        onDidChangeState(listener) {
            this.stateListener = listener;
            return disposable;
        }
        async start() { this.stateListener?.({ newState: 2 }); }
        async dispose() {
            this.disposed = true;
            this.stateListener?.({ newState: 1 });
        }
    }

    const originalLoad = Module._load;
    let extension;
    try {
        Module._load = function(request, parent, isMain) {
            if (request === 'vscode') return vscode;
            if (request === 'vscode-languageclient/node') {
                return {
                    LanguageClient: FakeLanguageClient,
                    State: { Stopped: 1, Running: 2, Starting: 3 },
                    TransportKind: { stdio: 1 }
                };
            }
            return originalLoad.call(this, request, parent, isMain);
        };
        delete require.cache[extensionPath];
        extension = require(extensionPath);
        extension.activate({
            subscriptions: [],
            asAbsolutePath: relative => path.join(staged, relative)
        });
        await commands.get('nexcode.lsp.start')();

        assert.equal(clients.length, 1);
        assert.equal(statusBarItem.text, '$(symbol-method) 1 language server');
        assert.match(statusBarItem.tooltip, /TypeScript and JavaScript/);
        assert.equal(statusBarItem.command, 'nexcode.lsp.restart');
        clients[0].stateListener({ newState: 1 });
        assert.equal(statusBarItem.text, '$(warning) 1 language server stopped');
        assert.match(statusBarItem.tooltip, /stopped/);
        assert.equal(clients[0].serverOptions.command, process.execPath);
        assert.deepEqual(clients[0].serverOptions.args, [
            path.join(staged, 'typescript-language-server/lib/cli.mjs'),
            '--stdio'
        ]);
        assert.deepEqual(clients[0].clientOptions.documentSelector.map(item => item.language), [
            'typescript', 'typescriptreact', 'javascript', 'javascriptreact'
        ]);
        assert.equal(
            clients[0].clientOptions.initializationOptions.tsserver.path,
            path.join(staged, 'typescript/lib/tsserver.js')
        );
        await commands.get('nexcode.lsp.restart')();
        assert.equal(clients[0].disposed, true);
        assert.equal(clients.length, 2);
        assert.deepEqual(clients[1].serverOptions.args, [
            path.join(staged, 'typescript-language-server/lib/cli.mjs'),
            '--stdio'
        ]);
        await commands.get('nexcode.lsp.stop')();
        assert.equal(clients[1].disposed, true);
        assert.equal(statusBarItem.text, '$(symbol-method) Language servers');
        assert.equal(statusBarItem.command, 'nexcode.lsp.start');

        selectedServer = 'Pyright';
        await commands.get('nexcode.lsp.start')();
        assert.equal(clients.length, 3);
        assert.deepEqual(clients[2].serverOptions, {
            module: path.join(staged, 'pyright/langserver.index.js'),
            transport: 1
        });
        assert.deepEqual(clients[2].clientOptions.documentSelector, [
            { scheme: 'file', language: 'python' }
        ]);
        await commands.get('nexcode.lsp.stop')();
        assert.equal(clients[2].disposed, true);
        assert.ok(warnings.some(message => /bundled TypeScript\/JavaScript server/.test(message)));
        assert.ok(warnings.some(message => /bundled Pyright/.test(message)));
        assert.deepEqual(errors, []);
    } finally {
        if (extension) await extension.deactivate();
        Module._load = originalLoad;
        delete require.cache[extensionPath];
    }
});

test('publishes provider capabilities without assuming feature parity', () => {
    const ollama = providerCapabilities.find(provider => provider.id === 'ollama');
    const compatible = providerCapabilities.find(provider => provider.id === 'openai-compatible');
    const gemini = providerCapabilities.find(provider => provider.id === 'gemini');
    const anthropic = providerCapabilities.find(provider => provider.id === 'anthropic');
    assert.equal(ollama?.local, true);
    assert.equal(ollama?.streaming, true);
    assert.equal(compatible?.toolCalling, false);
    assert.equal(compatible?.streaming, true);
    assert.equal(gemini?.local, false);
    assert.equal(gemini?.streaming, true);
    assert.equal(anthropic?.local, false);
    assert.equal(anthropic?.streaming, true);
});

import { analyzeTrace } from '../nexcode/lib/browser/trace-analysis.js';
test('offline triage maps JS and Python locations, including local Windows paths and Unicode', () => {
    const report = analyzeTrace([
        'TypeError: private payload',
        ' at named (C:\\Work Space\\src\\main.ts:5:2)',
        ' at async file:///C:/Work%20Space/src/main.ts:5:2',
        ' at ./app.js:1:3',
        ' File "src/தமிழ்.py", line 8, in run'
    ].join('\n'), 'C:\\Work Space');
    assert.equal(report.category, 'Type mismatch');
    assert.ok(!JSON.stringify(report).includes('private payload'));
    assert.deepEqual(report.frames, [
        { path: 'src/main.ts', line: 5, column: 2 },
        { path: 'app.js', line: 1, column: 3 },
        { path: 'src/தமிழ்.py', line: 8, column: 1 }
    ]);
});
test('stack trace navigation rejects nonlocal, traversal, metadata and oversized input', () => {
    const paths = ['../main.js', '/project2/main.py', 'https://x/main.ts', '//share/m.ts', 'file:///etc/y.py',
        'C:/other/test.js', 'src/../file.js', 'src/%2e%2e/a.ts', 'aux.ts', '.git/config.js', 'q.txt:stream.ts', 'file.txt'];
    assert.deepEqual(analyzeTrace(paths.map(p => 'at run (' + p + ':1:1)').join('\n'), '/project').frames, []);
    assert.deepEqual(analyzeTrace('at bad.js:0:1\nat bad.js:1:0', '/project').frames, []);
    assert.equal(analyzeTrace(Array.from({ length: 60 }, (_, i) => 'at f' + i + '.js:1:2').join('\n'), '/project').frames.length, 48);
    assert.throws(() => analyzeTrace('x'.repeat(65537), '/project'));
});

test('compiler and Go frames support colored local paths without opening external sources', () => {
    const report = analyzeTrace([
        '\x1b[31msrc/main.tsx(11,9): error TS2322: mismatch\x1b[0m',
        '  --> src/lib.rs:10:4',
        '  C:\\Projects\\demo\\cmd\\main.go:72 +0x45',
        '  --> ../outside.rs:2:4',
        '  C:\\Other\\file.go:1 +0xa',
        '  https://example.com/a.ts(1,1): error TS2345: no',
        '  --> .git/hidden.rs:2:1'
    ].join('\n'), 'C:\\Projects\\demo');
    assert.deepEqual(report.frames, [
        {path:'src/main.tsx', line:11, column:9},
        {path:'src/lib.rs', line:10, column:4},
        {path:'cmd/main.go', line:72, column:1}
    ]);
});

test('compiler traces map MSVC, Roslyn, Clang, javac and pretty TypeScript diagnostics', () => {
    const report = analyzeTrace([
        'C:\\Work Space\\src\\lib.cpp(25): fatal error C1083: Cannot open include file',
        'src/lib.cpp:25:1: error: duplicate location',
        'src/Foo.cs(10,4): error CS0029: Cannot convert',
        'src/தமிழ்.hpp:4:9: warning: unused',
        'src/Hello.java:16: error: missing symbol',
        '\x1b[96msrc/web.tsx\x1b[0m:11:5 - error TS2322: mismatch'
    ].join('\n'), 'C:\\Work Space');
    assert.equal(report.category, 'Missing dependency');
    assert.deepEqual(report.frames, [
        {path:'src/lib.cpp', line:25, column:1},
        {path:'src/Foo.cs', line:10, column:4},
        {path:'src/தமிழ்.hpp', line:4, column:9},
        {path:'src/Hello.java', line:16, column:1},
        {path:'src/web.tsx', line:11, column:5}
    ]);
});

test('compiler traces reject unsafe paths and invalid coordinates without guessing a file', () => {
    assert.deepEqual(analyzeTrace([
        '../src/bad.hpp:4:2: warning: bad',
        'https://bad.example/X.java:14: error: bad',
        'C:\\Other\\file.cpp(3): error C1083: bad',
        'src/nul.cs(1,1): error CS0246: bad',
        'src/hello.ts:0:1 - error TS2307: bad',
        'src/test.c:12:0: error: bad',
        'src/.hidden/x.h:2:1: error: bad'
    ].join('\n'), 'C:\\Work Space').frames, []);
});
