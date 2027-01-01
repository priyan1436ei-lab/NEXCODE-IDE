import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const src = resolve(import.meta.dirname,'../language-host');
const out = resolve(import.meta.dirname,'../electron-app/server-plugins/nexcode-language-host');
rmSync(out,{force:true,recursive:true});
mkdirSync(out,{recursive:true});
const manifest = JSON.parse(readFileSync(src+'/package.json','utf8'));
delete manifest.dependencies;
writeFileSync(out+'/package.json', JSON.stringify(manifest,null,2));
await build({entryPoints:[src+'/extension.js'],outfile:out+'/extension.js',bundle:true,external:['vscode'],platform:'node',format:'cjs'});
cpSync(src+'/node_modules/pyright',out+'/pyright',{recursive:true});
cpSync(src+'/node_modules/typescript',out+'/typescript',{recursive:true});
cpSync(src+'/node_modules/typescript-language-server',out+'/typescript-language-server',{recursive:true});
for (const name of readdirSync(src+'/node_modules').filter(n=>!n.startsWith('.'))) {
    const dir = src+'/node_modules/'+name;
    for (const file of readdirSync(dir).filter(n=>/^(license|notice|copyright)/i.test(n)))
        cpSync(dir+'/'+file,out+'/'+name+'-'+file);
}
