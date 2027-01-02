import assert from 'node:assert/strict';
import test from 'node:test';
import {
    loadProjectPathConfig,
    parseProjectPathConfig,
    pathAliasImports,
    relativeImports,
    resolvePathAlias,
    resolveRelativeImport
} from '../nexcode/lib/browser/import-analysis.js';

test('extracts static, dynamic, re-export and require module strings from syntax, not comments', () => {
    const source = [
        "// import './comment';",
        "const text = \"require('./decoy')\";",
        "import type { T } from './types';",
        "export { feature } from './feature';",
        "const module = require('../common');",
        "const lazy = import('./lazy');",
        "import 'unrelated-package';",
        "import './types';"
    ].join('\n');
    assert.deepEqual(relativeImports(source, 'src/index.ts'), ['./types', './feature', '../common', './lazy']);
    assert.deepEqual(relativeImports(source, 'notes.md'), []);
});

test('relative import resolution blocks escapes and protected workspace metadata', () => {
    assert.equal(resolveRelativeImport('src/a.ts', '../common'), 'common');
    assert.equal(resolveRelativeImport('src/a.ts', '../../outside'), undefined);
    assert.equal(resolveRelativeImport('src/a.ts', '../.GIT/config'), undefined);
    assert.equal(resolveRelativeImport('src/a.ts', 'package'), undefined);
});

test('project path aliases resolve JSONC mappings by TypeScript specificity without leaving the workspace', () => {
    const config = parseProjectPathConfig(`{
        // The narrower mapping takes precedence over @/*.
        "compilerOptions": {
            "baseUrl": "src",
            "paths": {
                "@/*": ["*"],
                "@core/*": ["core/*"],
                "@exact": ["models/index"]
            }
        }
    }`);
    assert.ok(config);
    assert.deepEqual(resolvePathAlias('@core/engine', config), ['src/core/engine']);
    assert.deepEqual(resolvePathAlias('@/engine', config), ['src/engine']);
    assert.deepEqual(resolvePathAlias('@exact', config), ['src/models/index']);
    assert.deepEqual(pathAliasImports(
        "import { run } from '@core/engine'; import external from 'external-package';",
        'src/main.ts',
        config
    ), ['@core/engine']);

    const unsafe = parseProjectPathConfig(JSON.stringify({
        compilerOptions: { paths: { '@/*': ['../../outside/*', '.git/*', 'node_modules/*'] } }
    }));
    assert.ok(unsafe);
    assert.deepEqual(resolvePathAlias('@/secret', unsafe), []);
    assert.deepEqual(pathAliasImports("import '@/secret';", 'main.ts', unsafe), ['@/secret']);
});

test('project path alias parsing rejects malformed configuration explicitly', () => {
    assert.throws(() => parseProjectPathConfig('{"compilerOptions":'));
    assert.throws(() => parseProjectPathConfig(JSON.stringify({
        compilerOptions: { paths: { '@**/*': ['src/*'] } }
    })), /at most one wildcard/);
    assert.throws(() => parseProjectPathConfig(JSON.stringify({
        compilerOptions: { paths: { '@/*': ['src/**'] } }
    })), /at most one wildcard/);
});

test('loads inherited local path aliases using their declaring config directory', async () => {
    const configs = new Map([
        ['tsconfig.json', JSON.stringify({ extends: './configs/base' })],
        ['configs/base.json', JSON.stringify({
            compilerOptions: { paths: { '@shared/*': ['shared/*'] } }
        })]
    ]);
    const inherited = await loadProjectPathConfig('tsconfig.json', async file => configs.get(file));
    assert.ok(inherited);
    assert.deepEqual(resolvePathAlias('@shared/model', inherited), ['configs/shared/model']);

    configs.set('tsconfig.json', JSON.stringify({
        extends: './configs/base.json',
        compilerOptions: { paths: { '@app/*': ['app/*'] } }
    }));
    configs.set('configs/base.json', JSON.stringify({
        compilerOptions: {
            baseUrl: 'src',
            paths: { '@shared/*': ['shared/*'] }
        }
    }));
    const overridden = await loadProjectPathConfig('tsconfig.json', async file => configs.get(file));
    assert.ok(overridden);
    assert.deepEqual(resolvePathAlias('@app/model', overridden), ['configs/src/app/model']);
    assert.deepEqual(resolvePathAlias('@shared/model', overridden), []);
});

test('rejects unsafe, cyclic, missing and unsupported inherited project configs', async () => {
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async () =>
        JSON.stringify({ extends: '../outside.json' })), /inside the workspace/);

    const cycle = new Map([
        ['tsconfig.json', JSON.stringify({ extends: './base.json' })],
        ['base.json', JSON.stringify({ extends: './tsconfig.json' })]
    ]);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async file => cycle.get(file)), /contains a cycle/);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async file =>
        file === 'tsconfig.json' ? JSON.stringify({ extends: './missing.json' }) : undefined), /was not found/);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async () =>
        JSON.stringify({ extends: ['./base.json', 3] })), /only local JSON file paths/);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async path =>
        path === 'tsconfig.json' ? JSON.stringify({ extends: '@tsconfig/not-installed/tsconfig.json' }) : undefined),
    /not found inside the workspace/);
});

test('merges local extends arrays in TypeScript precedence order', async () => {
    const configs = new Map([
        ['tsconfig.json', JSON.stringify({ extends: ['./first.json', './second.json'] })],
        ['first.json', JSON.stringify({
            compilerOptions: { baseUrl: 'src', paths: { '@which/*': ['first/*'] } }
        })],
        ['second.json', JSON.stringify({
            compilerOptions: { paths: { '@which/*': ['second/*'] } }
        })]
    ]);
    const config = await loadProjectPathConfig('tsconfig.json', async path => configs.get(path));
    assert.ok(config);
    assert.deepEqual(resolvePathAlias('@which/module', config), ['src/second/module']);
});

test('resolves package config extends only from workspace node_modules', async () => {
    const configs = new Map([
        ['packages/app/tsconfig.json', JSON.stringify({
            extends: '@config/base',
            compilerOptions: { baseUrl: '.', paths: { '@app/*': ['src/*'] } }
        })],
        ['node_modules/@config/base/tsconfig.json', JSON.stringify({ extends: './shared.json' })],
        ['node_modules/@config/base/shared.json', JSON.stringify({ compilerOptions: { target: 'ES2022' } })]
    ]);
    const config = await loadProjectPathConfig('packages/app/tsconfig.json', async path => configs.get(path));
    assert.ok(config);
    assert.deepEqual(resolvePathAlias('@app/module', config), ['packages/app/src/module']);
});

test('resolves a package tsconfig entry and blocks entries escaping the workspace', async () => {
    const configs = new Map([
        ['tsconfig.json', JSON.stringify({ extends: 'config-package' })],
        ['node_modules/config-package/package.json', JSON.stringify({ tsconfig: './configs/base.json' })],
        ['node_modules/config-package/configs/base.json', JSON.stringify({
            compilerOptions: { paths: { '@package/*': ['source/*'] } }
        })]
    ]);
    const config = await loadProjectPathConfig('tsconfig.json', async path => configs.get(path));
    assert.ok(config);
    assert.equal(config.baseUrl, 'node_modules/config-package/configs');
    assert.deepEqual(config.paths, [{ pattern: '@package/*', targets: ['source/*'] }]);

    const unsafe = new Map([
        ['tsconfig.json', JSON.stringify({ extends: 'unsafe-config' })],
        ['node_modules/unsafe-config/package.json', JSON.stringify({ tsconfig: '../../../outside.json' })]
    ]);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async path => unsafe.get(path)),
        /must stay inside the workspace/);
});

test('bounds inherited config chains to 16 files', async () => {
    const makeChain = (length) => new Map(Array.from({ length }, (_, index) => {
        const path = index === 0 ? 'tsconfig.json' : `base-${index}.json`;
        const content = index < length - 1
            ? { extends: `./base-${index + 1}` }
            : { compilerOptions: { paths: { '@/*': ['src/*'] } } };
        return [path, JSON.stringify(content)];
    }));
    const acceptedConfigs = makeChain(16);
    const accepted = await loadProjectPathConfig('tsconfig.json', async path => acceptedConfigs.get(path));
    assert.ok(accepted);
    const oversized = makeChain(17);
    await assert.rejects(loadProjectPathConfig('tsconfig.json', async path => oversized.get(path)), /exceeds 16 files/);
});
