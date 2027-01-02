import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(new URL('../language-host/package.json',import.meta.url));
const rpc = require('vscode-jsonrpc/node');
const bundled = resolve(import.meta.dirname,'../electron-app/server-plugins/nexcode-language-host');
const requestedTimeoutMs = Number(process.env.NEXCODE_LSP_TIMEOUT_MS);
const timeoutMs = Number.isSafeInteger(requestedTimeoutMs) && requestedTimeoutMs > 0 ? requestedTimeoutMs : 60_000;

async function qualify({name,command,args,language,main,dependency,hasDiagnostic,cleanText,initializationOptions,projectConfig,projectConfigName}) {
    const dir = mkdtempSync(join(tmpdir(),'NEXCODE language test '));
    const child = spawn(command,args,{cwd:dir,stdio:['pipe','pipe','inherit']});
    const exited = new Promise(resolve=>child.once('exit',resolve));
    const client = rpc.createMessageConnection(new rpc.StreamMessageReader(child.stdout),new rpc.StreamMessageWriter(child.stdin));
    try {
        const uri = pathToFileURL(join(dir,main.name)).href;
        const rootUri = pathToFileURL(dir).href;
        const dependencyPath = join(dir,dependency.name);
        mkdirSync(dirname(dependencyPath),{recursive:true});
        writeFileSync(dependencyPath,dependency.text);
        writeFileSync(join(dir,main.name),main.diskText ?? main.text);
        if (projectConfig) writeFileSync(join(dir,projectConfigName ?? 'tsconfig.json'),JSON.stringify(projectConfig));
        const diagnostic = Promise.withResolvers();
        const cleared = Promise.withResolvers();
        let latestDiagnostics = [];
        let edited = false;
        let stage = 'initialization';
        client.onRequest('workspace/configuration',params=>params.items.map(()=>({})));
        client.onRequest('workspace/workspaceFolders',()=>[{uri:rootUri,name:'example'}]);
        client.onRequest('client/registerCapability',()=>null);
        client.onRequest('window/workDoneProgress/create',()=>null);
        client.onNotification('textDocument/publishDiagnostics',p=>{
            const key = value => process.platform === 'win32' ? fileURLToPath(value).toLowerCase() : fileURLToPath(value);
            if (key(p.uri) !== key(uri)) return;
            latestDiagnostics = p.diagnostics;
            if (p.diagnostics.some(hasDiagnostic)) diagnostic.resolve();
            if (edited && p.diagnostics.length===0) cleared.resolve();
        });
        client.listen();
        const pending = promise => new Promise((resolve,reject)=>{
            const timeout = setTimeout(()=>{
                child.kill();
                const details = stage === 'initial diagnostics'
                    ? '; latest diagnostics: '+JSON.stringify(latestDiagnostics.map(({code,message})=>({code,message})))
                    : '';
                reject(new Error(name+' language server timeout during '+stage+details));
            },timeoutMs);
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
                textDocument:{
                    publishDiagnostics:{relatedInformation:true},
                    references:{dynamicRegistration:false},
                    rename:{dynamicRegistration:false,prepareSupport:true}
                }
            },
            initializationOptions
        }));
        await client.sendNotification('initialized',{});
        await client.sendNotification('textDocument/didOpen',{
            textDocument:{uri,version:1,languageId:language,text:main.text}
        });
        stage = 'initial diagnostics';
        await pending(diagnostic.promise);
        const position = {textDocument:{uri},position:main.position};
        stage = 'definition';
        const definition = await pending(client.sendRequest('textDocument/definition',position));
        assert.ok(definition.some(link=>(link.uri || link.targetUri).toLowerCase().endsWith('/'+dependency.name.toLowerCase())));
        stage = 'hover';
        assert.ok((await pending(client.sendRequest('textDocument/hover',position))).contents);
        stage = 'completion';
        const completion = await pending(client.sendRequest('textDocument/completion',position));
        const completionItems = Array.isArray(completion) ? completion : completion?.items || [];
        assert.ok(completionItems.some(item => item.label === 'total'));
        stage = 'references';
        const references = await pending(client.sendRequest('textDocument/references',{
            ...position,context:{includeDeclaration:true}
        }));
        assert.ok(references.some(location => basename(fileURLToPath(location.uri)).toLowerCase() === main.name.toLowerCase()));
        assert.ok(references.some(location => basename(fileURLToPath(location.uri)).toLowerCase() === basename(dependency.name).toLowerCase()));
        stage = 'rename';
        const rename = await pending(client.sendRequest('textDocument/rename',{
            textDocument:{uri},position:main.renamePosition,newName:'combined'
        }));
        const renamedUris = [
            ...Object.keys(rename.changes || {}),
            ...(rename.documentChanges || []).map(change => change.textDocument?.uri).filter(Boolean)
        ].map(value => basename(fileURLToPath(value)).toLowerCase());
        assert.ok(renamedUris.includes(main.name.toLowerCase()));
        const editCount = Object.values(rename.changes || {}).reduce((count, edits) => count + edits.length, 0)
            + (rename.documentChanges || []).reduce((count, change) => count + (change.edits?.length || 0), 0);
        assert.ok(editCount >= 2);
        if (name === 'TypeScript') {
            stage = 'formatting';
            const formatting = await pending(client.sendRequest('textDocument/formatting',{
                textDocument:{uri},options:{tabSize:4,insertSpaces:true}
            }));
            assert.ok(formatting.length > 0);
        }
        edited = true;
        stage = 'updated diagnostics';
        await client.sendNotification('textDocument/didChange',{
            textDocument:{uri,version:2},
            contentChanges:[{text:cleanText}]
        });
        await pending(cleared.promise);
        stage = 'shutdown';
        await client.sendRequest('shutdown');
        await client.sendNotification('exit');
        await pending(exited);
        const aliasConfig = name === 'TypeScript' ? 'tsconfig path aliases'
            : name === 'JavaScript' ? 'jsconfig path aliases' : undefined;
        console.log('PASS '+name+': unsaved diagnostics, completion, cross-file definition/references, hover, local rename'
            +(name === 'TypeScript' ? ', formatting' : '')
            +(aliasConfig ? `, ${aliasConfig}` : '')+', and diagnostic clearing');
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
        diskText:'from model import total\nresult = total(0)\nprint(result)\n',
        text:'from model import total\nresult = total("wrong")\nprint(result)\n',
        position:{line:1,character:11},
        renamePosition:{line:1,character:2}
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
        name:'src/model.ts',
        text:'export function total(value: number): number { return value + 1; }\n'
    },
    main:{
        name:'main.ts',
        diskText:"import { total } from '@/model';\nconst result=total(0);\nconsole.log(result);\nvoid result;\n",
        text:"import { total } from '@/model';\nconst result=total(\"wrong\");\nconsole.log(result);\nvoid result;\n",
        position:{line:1,character:17},
        renamePosition:{line:1,character:6}
    },
    hasDiagnostic:diagnostic=>String(diagnostic.code)==='2345',
    cleanText:"import { total } from '@/model';\nconst result = total(42);\nvoid result;\n",
    initializationOptions:{
        tsserver:{path:resolve(bundled,'typescript/lib/tsserver.js')}
    },
    projectConfig:{compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']},strict:true}}
});

await qualify({
    name:'JavaScript',
    command:process.execPath,
    args:[resolve(bundled,'typescript-language-server/lib/cli.mjs'),'--stdio'],
    language:'javascript',
    dependency:{
        name:'src/model.js',
        text:'/** @param {number} value */\nexport function total(value) { return value + 1; }\n'
    },
    main:{
        name:'main.js',
        diskText:"import { total } from '@/model';\nconst result=total(0);\nconsole.log(result);\nvoid result;\n",
        text:"import { total } from '@/model';\nconst result=total(\"wrong\");\nconsole.log(result);\nvoid result;\n",
        position:{line:1,character:17},
        renamePosition:{line:0,character:6}
    },
    hasDiagnostic:diagnostic=>String(diagnostic.code)==='2345',
    cleanText:"import { total } from '@/model';\nconst result = total(42);\nconsole.log(result);\nvoid result;\n",
    initializationOptions:{
        tsserver:{path:resolve(bundled,'typescript/lib/tsserver.js')}
    },
    projectConfigName:'jsconfig.json',
    projectConfig:{compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']},checkJs:true,strict:true}}
});
