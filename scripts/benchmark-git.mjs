import { GitServiceImpl } from '../nexcode/lib/node/git-service.js';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const dir = await mkdtemp(join(tmpdir(), 'nx-status-'));
try {
    const git = (...args) => execFileSync('git', args, { cwd: dir });
    git('init','-q','-b','main');
    for (let i=0;i<1000;i+=50) await Promise.all(Array.from({length:50},(_,j)=>writeFile(join(dir,'module'+(i+j)+'.ts'),'export const x = 1;\n')));
    git('add','.');
    git('-c','user.name=Benchmark','-c','user.email=test@example.invalid','commit','-qm','initial');
    const service = new GitServiceImpl();
    for (const phase of ['clean','modified']) {
        if (phase === 'modified') await writeFile(join(dir,'module1.ts'),'export const x = 2;\n');
        const times = [];
        for (let i=0;i<23;i++) {
            const start = performance.now();
            const result = await service.inspect(dir);
            if (i>=2) times.push(performance.now()-start);
            assert.equal(result.branch,'main');
            assert.equal(result.status.length,phase==='clean'?0:1);
            assert.equal(Boolean(result.diff),phase==='modified');
        }
        times.sort((a,b)=>a-b);
        console.log({phase,files:1000,samples:times.length,medianMs:times[10],p95Ms:times[19]});
    }
} finally { await rm(dir,{recursive:true,force:true}); }
