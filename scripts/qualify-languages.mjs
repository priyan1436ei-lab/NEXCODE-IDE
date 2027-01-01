import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../language-host/package.json',import.meta.url));
const rpc = require('vscode-jsonrpc/node');
const bundled = resolve(import.meta.dirname,'../electron-app/server-plugins/nexcode-language-host');

async function qualify({name,command,args,language,main,dependency,hasDiagnostic,cleanText,initializationOptions}) {
    const dir = mkdtempSync(join(tmpdir(),'NEXCODE language test '));
    const child = spawn(command,args,{cwd:dir,stdio:['pipe','pipe','inherit']});
    const exited = new Promise(resolve=>child.once('exit',resolve));
    const client = rpc.createMessageConnection(new rpc.StreamMessageReader(child.stdout),new rpc.StreamMessageWriter(child.stdin));
    try {
        const uri = pathToFileURL(join(dir,main.name)).href;
        const rootUri = pathToFileURL(dir).href;
        writeFileSync(join(dir,dependency.name),dependency.text);
        const diagnostic = Promise.withResolvers();
        const cleared = Promise.withResolvers();
        let edited = false;
        client.onRequest('workspace/configuration',params=>params.items.map(()=>({})));
        client.onRequest('workspace/workspaceFolders',()=>[{uri:rootUri,name:'example'}]);
        client.onRequest('client/registerCapability',()=>null);
        client.onRequest('window/workDoneProgress/create',()=>null);
        client.onNotification('textDocument/publishDiagnostics',p=>{
            const key = value => process.platform === 'win32' ? fileURLToPath(value).toLowerCase() : fileURLToPath(value);
            if (key(p.uri) !== key(uri)) return;
            if (p.diagnostics.some(hasDiagnostic)) diagnostic.resolve();
            if (edited && p.diagnostics.length===0) cleared.resolve();
        });
        client.listen();
        const pending = promise => new Promise((resolve,reject)=>{
            const timeout = setTimeout(()=>{
                child.kill();
                reject(new Error(name+' language server timeout'));
            },60000);
            promise.then(
                value=>{clearTimeout(timeout);resolve(value);},
                error=>{clearTimeout(timeout);reject(error);}
            );
        });
        await pending(client.sendRequest('initialize',{
            processId:process.pid,
            rootUri,
            capabilities:{
                workspace:{configuration:true,workspaceFolders:true},
                textDocument:{publishDiagnostics:{relatedInformation:true}}
            },
            initializationOptions
        }));
        await client.sendNotification('initialized',{});
        await client.sendNotification('textDocument/didOpen',{
            textDocument:{uri,version:1,languageId:language,text:main.text}
        });
        await pending(diagnostic.promise);
        const position = {textDocument:{uri},position:main.position};
        const definition = await pending(client.sendRequest('textDocument/definition',position));
        assert.ok(definition.some(link=>(link.uri || link.targetUri).toLowerCase().endsWith('/'+dependency.name.toLowerCase())));
        assert.ok((await pending(client.sendRequest('textDocument/hover',position))).contents);
        edited = true;
        await client.sendNotification('textDocument/didChange',{
            textDocument:{uri,version:2},
            contentChanges:[{text:cleanText}]
        });
        await pending(cleared.promise);
        await client.sendRequest('shutdown');
        await client.sendNotification('exit');
        await pending(exited);
        console.log('PASS '+name+': unsaved diagnostics, cross-file definition, hover and diagnostic clearing');
    } finally {
        client.dispose();
        if (child.exitCode===null && child.signalCode===null) {
            child.kill();
            await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,5000))]);
        }
        rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
    }
}

await qualify({
    name:'Pyright',
    command:process.execPath,
    args:[resolve(bundled,'pyright/langserver.index.js'),'--stdio'],
    language:'python',
    dependency:{name:'model.py',text:'def total(value: int) -> int:\n    return value + 1\n'},
    main:{
        name:'main.py',
        text:'from model import total\nresult = total("wrong")\n',
        position:{line:1,character:11}
    },
    hasDiagnostic:diagnostic=>diagnostic.code==='reportArgumentType',
    cleanText:'from model import total\nresult = total(42)\n'
});

await qualify({
    name:'TypeScript',
    command:process.execPath,
    args:[resolve(bundled,'typescript-language-server/lib/cli.mjs'),'--stdio'],
    language:'typescript',
    dependency:{
        name:'model.ts',
        text:'export function total(value: number): number { return value + 1; }\n'
    },
    main:{
        name:'main.ts',
        text:'import { total } from "./model";\nconst result = total("wrong");\nvoid result;\n',
        position:{line:1,character:17}
    },
    hasDiagnostic:diagnostic=>String(diagnostic.code)==='2345',
    cleanText:'import { total } from "./model";\nconst result = total(42);\nvoid result;\n',
    initializationOptions:{
        tsserver:{path:resolve(bundled,'typescript/lib/tsserver.js')}
    }
});
