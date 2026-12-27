/**
 * This file can be edited to adjust the ESBuild build process.
 * To reset, delete this file and rerun theia build again.
 */
import { browserOptions, watch } from './gen-esbuild.browser.mjs';
import { nodeOptions } from './gen-esbuild.node.mjs';
import { electronOptions } from './gen-esbuild.electron.mjs';
import esbuild from 'esbuild';

// Share one editor API so Monaco grammar registrations reach Theia models.
browserOptions.plugins.unshift({
    name: 'nexcode-monaco-grammars',
    setup(build) {
        build.onResolve({ filter: /editor\/editor\.api\.js$/ }, args => {
            if (args.importer.replaceAll('\\', '/').includes('/monaco-editor/esm/vs/basic-languages/')) {
                return build.resolve('@theia/monaco-editor-core', { resolveDir: args.resolveDir, kind: args.kind });
            }
        });
    }
});

// Register the shipped VS Code extension before Theia starts plugin discovery.
nodeOptions.banner.js += `
if (require('node:path').basename(__filename) === 'electron-main.js') {
    const base = require('electron').app.isPackaged ? process.resourcesPath : require('node:path').resolve(__dirname, '../..');
    const folder = require('node:url').pathToFileURL(require('node:path').join(base, 'server-plugins')).href;
    const location = folder.replace(/^file:/, 'local-dir:').replaceAll(',', '%2C');
    process.env.THEIA_DEFAULT_PLUGINS = [process.env.THEIA_DEFAULT_PLUGINS, location].filter(Boolean).join(',');
}
`;

const browserContext = await esbuild.context(browserOptions);
const nodeContext = await esbuild.context(nodeOptions);
const electronContext = await esbuild.context(electronOptions);

if (watch) {
    await Promise.all([
        browserContext.watch(),
        nodeContext.watch(),
        electronContext.watch(),
    ]);
} else {
    try {
        await browserContext.rebuild();
        await browserContext.dispose();
        await nodeContext.rebuild();
        await nodeContext.dispose();
        await electronContext.rebuild();
        await electronContext.dispose();
    } catch {
        process.exit(1);
    }
}
