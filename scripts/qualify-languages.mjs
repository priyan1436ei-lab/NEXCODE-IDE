import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const require = createRequire(new URL('../language-host/package.json',import.meta.url));
const rpc = require('vscode-jsonrpc/node');
const dir = mkdtempSync(join(tmpdir(),'NEXCODE language test '));
const server = resolve(import.meta.dirname,'../electron-app/server-plugins/nexcode-language-host/pyright/langserver.index.js');
const child = spawn(process.execPath,[server,'--stdio'],{cwd:dir,stdio:['pipe','pipe','inherit']});
const client = rpc.createMessageConnection(new rpc.StreamMessageReader(child.stdout),new rpc.StreamMessageWriter(child.stdin));
const timeout = setTimeout(()=>{child.kill();throw new Error('Language server timeout');},60000);
try {
    const uri = pathToFileURL(join(dir,'main.py')).href;
    const rootUri = pathToFileURL(dir).href;
    writeFileSync(join(dir,'model.py'),'def total(value: int) -> int:\n    return value + 1\n');
    const text = 'from model import total\nresult = total("wrong")\n';
    const diagnostic = Promise.withResolvers();
    const cleared = Promise.withResolvers();
    let edited = false;
    client.onNotification('textDocument/publishDiagnostics',p=>{
        if (p.uri !== uri) return;
        if (p.diagnostics.some(d=>d.code==='reportArgumentType')) diagnostic.resolve();
        if (edited && p.diagnostics.length===0) cleared.resolve();
    });
    client.listen();
    await client.sendRequest('initialize',{processId:process.pid,rootUri,capabilities:{},workspaceFolders:[{uri:rootUri,name:'example'}]});
    await client.sendNotification('initialized',{});
    await client.sendNotification('textDocument/didOpen',{textDocument:{uri,version:1,languageId:'python',text}});
    await diagnostic.promise;
    const pos = {textDocument:{uri},position:{line:1,character:11}};
    const def = await client.sendRequest('textDocument/definition',pos);
    assert.ok(def.some(link=>(link.uri || link.targetUri).endsWith('/model.py')));
    assert.ok((await client.sendRequest('textDocument/hover',pos)).contents);
    edited = true;
    await client.sendNotification('textDocument/didChange',{textDocument:{uri,version:2},contentChanges:[{text:text.replace('"wrong"','42')}]});
    await cleared.promise;
    await client.sendRequest('shutdown');
    await client.sendNotification('exit');
    console.log('PASS Pyright: unsaved diagnostics, cross-file definition, hover and diagnostic clearing');
} finally {
    clearTimeout(timeout);
    client.dispose();
    child.kill();
    rmSync(dir,{recursive:true,force:true});
}
