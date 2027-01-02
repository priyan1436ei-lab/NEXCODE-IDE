import test from 'node:test';
import assert from 'node:assert/strict';
import { LanguageAnalysisImpl } from '../nexcode/lib/node/language-analysis.js';
import { runFile, executable, argument, plans, templates } from '../nexcode/lib/browser/tool-plans.js';
const engine = new LanguageAnalysisImpl();
const text = "import { total } from '@/model'; export const n = total('x');";
const req = {project:true, config:JSON.stringify({compilerOptions:{paths:{'@/*':['src/*']},noUnusedLocals:true}}),
    files:[{path:'src/model.ts',text:'export function total(x:number){return x+1}'},{path:'main.ts',text}], entry:'main.ts', offset:text.lastIndexOf('total')+1};
test('project aliases resolve unopened sources and report a real type error',async()=>{
    const result = await engine.analyze(req);
    assert.deepEqual(result.diagnostics.map(d=>d.code),[2345]);
    const fixed = await engine.analyze({...req,files:[req.files[0],{path:'main.ts',text:text.replace("'x'",'1')}]});
    assert.deepEqual(fixed.diagnostics,[]);
});
test('definition, references, rename and hover follow the compiler symbol',async()=>{
    const run = action=>engine.analyze({...req,action,newName:'sum'});
    assert.equal((await run('definition')).definitions[0].path,'src/model.ts');
    assert.ok((await run('references')).references.length>=2);
    assert.match((await run('hover')).hover,/number/);
    const changes=(await run('rename')).edits;
    assert.ok(changes.some(e=>e.path==='src/model.ts'));
    assert.ok(changes.some(e=>e.path==='main.ts'));
    await assert.rejects(engine.analyze({...req,action:'rename',newName:'if'}));
});
test('formatting, property suggestions, missing imports and unused imports',async()=>{
    const run=(action,text)=>engine.analyze({...req,config:undefined,action,offset:text.length,files:[req.files[0],{path:'main.ts',text}]});
    assert.ok((await run('format','const n=1')).edits.length);
    assert.ok((await run('completion','const item = {id: 10}; item.')).completions.includes('id'));
    assert.match((await run('fix','export const x = total(1);')).edits[0].text,/import.*total/);
    assert.ok((await run('imports',"import {total} from './src/model'; export const n = 1;")).edits.length);
});
test('project query accepts 100 files but rejects invalid paths',async()=>{
    const files=Array.from({length:100},(_,i)=>({path:i+'.ts',text:'export const id = '+i}));
    assert.deepEqual((await engine.analyze({files,entry:'1.ts',project:true})).diagnostics,[]);
    await assert.rejects(engine.analyze({...req,entry:'../main.ts'}));
});
test('runtime plans preserve spaces, reject unsafe inputs and gate mutating actions',()=>{
    assert.deepEqual(runFile('src/a b.py',{python:'C:/Program Files/Python/python.exe'},true),['C:/Program Files/Python/python.exe','./src/a b.py']);
    assert.deepEqual(runFile('main.cpp',{},true),['g++','./main.cpp','-o','./main.cpp.exe']);
    assert.throws(()=>runFile('../file.ts',{},true));
    assert.throws(()=>argument('-option'));
    assert.throws(()=>executable('python;echo'));
    assert.ok(plans.find(p=>p.label.includes('Push')).gates.includes('network'));
    assert.equal(Object.keys(templates).length,6);
});
import { firstConflict } from '../nexcode/lib/browser/tool-plans.js';
import { createPythonDebugAdapter, pythonDebug, verifyDebugpy } from '../nexcode/lib/node/python-debug.js';
test('merge review separates both edits and skips the diff3 base',()=>{
    assert.deepEqual(firstConflict('prefix\r\n<<<<<<< ours\r\nA\r\n||||||| common\r\nold\r\n=======\r\nB\r\n>>>>>>> theirs\r\n'),{start:2,end:8,ours:'A\r\n',theirs:'B\r\n'});
    assert.throws(()=>firstConflict('<<<<<<< left\nwrong\n'));
    assert.equal(firstConflict('ok'),undefined);
});
test('Python adapter resolves its interpreter, explains missing tools and accepts launches only',async()=>{
    const verifierCalls = [];
    const adapterContribution = createPythonDebugAdapter(async executable => verifierCalls.push(executable));
    const [config]=adapterContribution.provideDebugConfigurations();
    const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = mkdtempSync(join(tmpdir(), 'nexcode-python-debug-'));
    const command = process.platform === 'win32' ? 'python' : 'python3';
    const extension = process.platform === 'win32' ? '.exe' : '';
    const originalPath = process.env.PATH;
    try {
        const executable = join(root, command + extension);
        writeFileSync(executable, '');
        chmodSync(executable, 0o755);
        process.env.PATH = root;
        const adapter = await adapterContribution.provideDebugAdapterExecutable({...config,command:'other'});
        assert.equal(adapter.command, executable);
        assert.deepEqual(adapter.args,['-I','-m','debugpy.adapter']);
        assert.deepEqual(verifierCalls,[executable]);
        process.env.PATH = '';
        assert.throws(()=>adapterContribution.provideDebugAdapterExecutable(config),/Python debugging requires .* on PATH/);
        assert.throws(()=>pythonDebug.provideDebugAdapterExecutable({...config,request:'attach'}));
    } finally {
        if (originalPath === undefined) delete process.env.PATH;
        else process.env.PATH = originalPath;
        rmSync(root, {recursive:true,force:true});
    }
});

test('debugpy preflight uses an isolated bounded import and explains missing packages',async()=>{
    let invocation;
    await verifyDebugpy('python',async(...args)=>{invocation=args;});
    assert.deepEqual(invocation,[
        'python',
        ['-I','-c','import debugpy'],
        {timeout:5000,windowsHide:true,maxBuffer:16*1024}
    ]);
    await assert.rejects(
        verifyDebugpy('python',async()=>{throw new Error("No module named 'debugpy'");}),
        /cannot import debugpy\. Install debugpy into this interpreter/
    );
});

test('large path index follows unsaved imports, index modules and cycles without reading unrelated files', async () => {
    const { SourceIndex } = await import('../nexcode/lib/common/source-index.js');
    const index = new SourceIndex();
    for (let i=0;i<100000;i++) index.add('src/'+i+'.ts', 10);
    index.add('lib/index.ts', 30);
    assert.ok(index.large);
    const files = await index.snapshot('src/0.ts', new Map([['src/0.ts', "import '../lib'; import '../../lib'"]]), async path => {
        assert.equal(path, 'lib/index.ts');
        return "export * from '../src/0.js'";
    });
    assert.deepEqual([...files.keys()], ['src/0.ts','lib/index.ts']);
});

test('native DAP resolves fixed adapter executables and explains missing tools', async () => {
    const { nativeAdapters } = await import('../nexcode/lib/node/native-debug.js');
    const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = mkdtempSync(join(tmpdir(), 'nexcode-native-dap-'));
    const extension = process.platform === 'win32' ? '.exe' : '';
    const originalPath = process.env.PATH;
    try {
        for (const name of ['lldb-dap', 'gdb']) {
            const binary = join(root, name + extension);
            writeFileSync(binary, '');
            chmodSync(binary, 0o755);
        }
        process.env.PATH = root;
        assert.deepEqual(nativeAdapters.map(adapter => adapter.provideDebugAdapterExecutable({
            request:'launch',command:'untrusted'
        })), [
            {command:join(root, 'lldb-dap' + extension),args:[]},
            {command:join(root, 'gdb' + extension),args:['-nx','-i=dap']}
        ]);
        process.env.PATH = '';
        assert.throws(() => nativeAdapters[0].provideDebugAdapterExecutable({request:'launch'}),
            /requires lldb-dap.*on PATH/);
        for (const adapter of nativeAdapters) {
            assert.throws(() => adapter.provideDebugAdapterExecutable({request:'attach'}));
            assert.equal(adapter.provideDebugConfigurations()[0].type, adapter.type);
        }
    } finally {
        if (originalPath === undefined) delete process.env.PATH;
        else process.env.PATH = originalPath;
        rmSync(root, {recursive:true,force:true});
    }
});

test('WSL folder links are limited to the WSL sharing host', async () => {
    const {wslPath} = await import('../nexcode/lib/browser/tool-plans.js');
    assert.equal(wslPath('Ubuntu-24.04','/home/user/My repo'),'file://wsl.localhost/Ubuntu-24.04/home/user/My%20repo');
    for (const path of ['/home/../repo','//other','/home/back\\slash','/a:foo','/home/.']) assert.throws(()=>wslPath('Debian',path));
    assert.throws(()=>wslPath('bad/host','/home/user'));
});

test('out-of-order compiler results are invalid when an unsaved dependency changes, opens or closes', async () => {
    const { sameOverlay } = await import('../nexcode/lib/common/source-index.js');
    const before = new Map([['main.ts','run()'],['dep.ts','old']]);
    assert.ok(sameOverlay(before,new Map([...before].reverse())));
    assert.ok(!sameOverlay(before,new Map(before).set('dep.ts','new')));
    assert.ok(!sameOverlay(before,new Map(before).set('new.ts','')));
    assert.ok(!sameOverlay(before,new Map([['main.ts','run()']])));
});

test('rename rechecks every distinct target before editing and rejects external changes', async () => {
    const { verifyRenameTargets } = await import('../nexcode/lib/common/source-index.js');
    const sources = new Map([['a.ts','a'],['b.ts','b']]);
    const targets = ['a.ts','a.ts','b.ts'];
    const reads = [];
    await verifyRenameTargets(targets,sources,async path => { reads.push(path); return sources.get(path); });
    assert.deepEqual(reads,['a.ts','b.ts']);
    await assert.rejects(verifyRenameTargets(targets,sources,async path => path==='a.ts'?'a':'changed'),/cancelled/);
    await assert.rejects(verifyRenameTargets(['../escape.ts'],sources,async () => assert.fail()),/cancelled/);
});

test('language server stop during startup drains once before a new project starts', async () => {
    const { ServerPool } = await import('../language-host/lifecycle.js');
    const pool = new ServerPool();
    const ready = Promise.withResolvers();
    const events = [];
    const first = pool.start('Python',0,()=>({
        start:()=>ready.promise, dispose:()=>events.push('closed')
    }));
    await Promise.resolve();
    const closing = pool.stop();
    const second = pool.start('Python',1,()=>({
        start:()=>events.push('started'),dispose:()=>events.push('stopped')
    }));
    ready.resolve();
    assert.equal(await first,false);
    await closing;
    assert.equal(await second,true);
    assert.deepEqual(events,['closed','started']);
    await Promise.all([pool.stop(),pool.stop()]);
    assert.deepEqual(events,['closed','started','stopped']);
    assert.equal(await pool.start('Python',1,()=>assert.fail()),false);
});
