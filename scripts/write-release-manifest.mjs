import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
mkdirSync(distDir, { recursive: true });
const artifacts = readdirSync(distDir)
    .filter(file => statSync(path.join(distDir, file)).isFile())
    .sort()
    .map(file => {
        const filePath = path.join(distDir, file);
        return {
            file,
            sha256: createHash('sha256').update(readFileSync(filePath)).digest('hex'),
            bytes: statSync(filePath).size
        };
    });
const manifest = {
    schemaVersion: 1,
    product: 'NEXCODE',
    platform: 'win32-x64',
    generatedAt: new Date().toISOString(),
    artifacts
};
writeFileSync(path.join(distDir, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(`Release manifest written for ${artifacts.length} artifact${artifacts.length === 1 ? '' : 's'}.`);
