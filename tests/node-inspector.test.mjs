import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { InspectorClient } from '../scripts/node-inspector-client.mjs';

test('real Node inspector: pause, inspect local, step over, resume and exit', {timeout:30000}, async () => {
    const child = spawn(process.execPath, ['--inspect-brk=127.0.0.1:0', '-e', 'let value = 41;\ndebugger;\nvalue += 1;\nconsole.log(value);'], {stdio:['ignore','pipe','pipe'],windowsHide:true});
    const exit = once(child,'exit');
    let client;
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    try {
        const url = await new Promise((resolve,reject) => {
            let stderr = '';
            const timer = setTimeout(() => reject(new Error('Inspector endpoint not emitted')),5000);
            child.stderr.on('data', chunk => {
                stderr += chunk;
                const found = /ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]+/.exec(stderr);
                if (found) { clearTimeout(timer); resolve(found[0]); }
            });
            child.once('error', error => {clearTimeout(timer); reject(error);});
        });
        client = await InspectorClient.connect(url);
        await client.send('Runtime.enable');
        await client.send('Debugger.enable');
        await client.send('Runtime.runIfWaitingForDebugger');
        await client.waitFor('Debugger.paused');
        await client.send('Debugger.resume');
        const paused = await client.waitFor('Debugger.paused');
        const evaluate = async frame => (await client.send('Debugger.evaluateOnCallFrame', {
            callFrameId: frame.callFrames[0].callFrameId, expression:'value', returnByValue:true
        })).result.value;
        assert.equal(await evaluate(paused),41);
        await client.send('Debugger.stepOver');
        const stepped = await client.waitFor('Debugger.paused');
        // Step over from debugger statement pauses before the following statement.
        assert.equal(await evaluate(stepped),41);
        await client.send('Debugger.stepOver');
        assert.equal(await evaluate(await client.waitFor('Debugger.paused')),42);
        await client.send('Debugger.resume');
        client.close();
        const [code] = await exit;
        assert.equal(code,0);
        assert.equal(stdout.trim(),'42');
    } finally {
        client?.close();
        if (child.exitCode === null) child.kill();
    }
});
test('refuses a non-loopback inspector endpoint', async () => {
    await assert.rejects(InspectorClient.connect('ws://192.0.2.1:9229/session'), /loopback/);
});
