import { execFile } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Only a fresh, read-only staging directory is visible in the guest. No workspace,
// host paths from the model, shell interpolation or writable results channel.
export function sandboxConfig(folder: string, extension: string): string {
    if (!/^[A-Za-z]:\\/.test(folder) || /[\x00-\x1f<>"]/.test(folder) || !['js','cjs','mjs'].includes(extension)) {
        throw new Error('Unsupported sandbox staging location or file type.');
    }
    return '<Configuration><Networking>Disable</Networking><VGpu>Disable</VGpu>' +
        '<AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput><PrinterRedirection>Disable</PrinterRedirection>' +
        '<ClipboardRedirection>Disable</ClipboardRedirection><ProtectedClient>Enable</ProtectedClient>' +
        '<MappedFolders><MappedFolder><HostFolder>' + folder.replace(/&/g, '&amp;') +
        '</HostFolder><SandboxFolder>C:\\Review</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder></MappedFolders>' +
        '<LogonCommand><Command>cmd.exe /d /k C:\\Review\\node.exe C:\\Review\\proposal.' + extension +
        '</Command></LogonCommand></Configuration>';
}

let busy = false;
export async function runSandbox(source: string, extension: string): Promise<void> {
    if (process.platform !== 'win32') throw new Error('Windows Sandbox is required. No host fallback.');
    if (busy) throw new Error('Close the running sandbox first.');
    busy = true;
    let stage: string | undefined;
    try {
        const launcher = 'C:\\Windows\\System32\\WindowsSandbox.exe';
        const node = 'C:\\Program Files\\nodejs\\node.exe';
        await Promise.all([access(launcher), access(node)]).catch(() => {
            throw new Error('Enable Windows Sandbox and install Node.js in C:\\Program Files\\nodejs. Nothing ran.');
        });
        stage = await mkdtemp(join(tmpdir(), 'nx-review-'));
        const folder = join(stage, 'input');
        const config = sandboxConfig(folder, extension);
        await mkdir(folder);
        await copyFile(node, join(folder, 'node.exe'));
        await writeFile(join(folder, 'proposal.' + extension), source, {flag:'wx'});
        const file = join(stage, 'review.wsb');
        await writeFile(file, config, {flag:'wx'});
        await promisify(execFile)(launcher, [file], {cwd:stage, timeout: 15 * 60_000});
    } finally {
        try { if (stage) await rm(stage, {recursive:true, force:true, maxRetries:3}); }
        finally { busy = false; }
    }
}
