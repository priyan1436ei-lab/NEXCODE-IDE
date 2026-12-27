import type { PermissionKind } from './permission-policy';

export interface Plan { label: string; args: string[]; gates: PermissionKind[]; }
const edit: PermissionKind[] = ['workspace-edit'];
const remote: PermissionKind[] = ['network'];
const install: PermissionKind[] = ['network', 'install', 'workspace-edit'];
export const plans: Plan[] = [
    { label: 'Run Project (npm start)', args: ['npm','start'], gates: edit },
    { label: 'Start Development Server', args: ['npm','run','dev'], gates: edit },
    { label: 'Run Project Tests', args: ['npm','test'], gates: edit },
    { label: 'Run Python Tests', args: ['python','-m','unittest','discover'], gates: edit },
    { label: 'Node Test Coverage', args: ['node','--experimental-test-coverage','--test'], gates: edit },
    { label: 'Run Linter', args: ['npm','run','lint'], gates: edit },
    { label: 'List Installed Packages', args: ['npm','ls','--depth=0'], gates: [] },
    { label: 'Install Locked Dependencies', args: ['npm','ci'], gates: [...install, 'delete'] },
    { label: 'Git Fetch', args: ['git','fetch','--all'], gates: [...remote,...edit] },
    { label: 'Git Pull (fast forward only)', args: ['git','pull','--ff-only'], gates: [...remote,...edit] },
    { label: 'Git Push Current Branch', args: ['git','push','origin','HEAD'], gates: [...remote,...edit] },
    { label: 'Git Remote Overview', args: ['git','branch','-vv'], gates: [] },
    { label: 'GitHub Pull Requests', args: ['gh','pr','list'], gates: remote },
    { label: 'GitHub Issues', args: ['gh','issue','list'], gates: remote },
    { label: 'GitHub Actions', args: ['gh','run','list'], gates: remote },
    { label: 'Docker Containers', args: ['docker','ps','-a'], gates: remote },
    { label: 'Docker Resource Usage', args: ['docker','stats','--no-stream'], gates: remote },
    { label: 'Docker Compose Status', args: ['docker','compose','ps'], gates: remote },
    { label: 'WSL Distributions', args: ['wsl.exe','--list','--verbose'], gates: [] },
    { label: 'Open WSL Shell', args: ['wsl.exe'], gates: edit },
    { label: 'Dev Container Shell', args: ['devcontainer','exec','--workspace-folder','.','sh'], gates: [...remote,...edit] },
    { label: 'PostgreSQL Client', args: ['psql'], gates: [...remote,...edit] },
    { label: 'MySQL Client', args: ['mysql'], gates: [...remote,...edit] },
    { label: 'MongoDB Shell', args: ['mongosh'], gates: [...remote,...edit] }
];

export function argument(input: string): string {
    if (!/^[\w@][\w.@-]{0,160}$/.test(input)) throw new Error('Use a plain name without shell operators.');
    return input;
}
export function executable(value: string): string {
    if (!/^(?:[a-zA-Z]:[\\/]|\/)[\w. \\/-]+$/.test(value) && !/^[a-zA-Z][\w.+-]*$/.test(value))
        throw new Error('Choose a program name or an absolute executable path.');
    return value;
}
export function runFile(path: string, runtime: Record<string,string>, windows: boolean, profile = false): string[] {
    if (!/^[\w. /-]+$/.test(path) || path.split('/').some(s => !s || s === '..' || s === '.')) throw new Error('Unsupported file path.');
    const source = './' + path;
    const bin = (name: string) => executable(runtime[name] || name);
    const ext = path.slice(path.lastIndexOf('.') + 1);
    if (profile && !['js','cjs','mjs'].includes(ext)) throw new Error('Choose a Node.js source file to profile.');
    switch (ext) {
        case 'js': case 'cjs': case 'mjs': return [bin('node'), ...(profile ? ['--cpu-prof'] : []), source];
        case 'ts': case 'mts': case 'cts': return [bin('node'), '--experimental-strip-types', source];
        case 'py': return [bin('python'), source];
        case 'java': return [bin('java'), source];
        case 'go': return ['go','run',source];
        case 'c': case 'cpp': case 'cc': case 'cxx':
            return [bin(ext === 'c' ? 'gcc' : 'g++'), source, '-o', source + (windows ? '.exe' : '.out')];
        default: throw new Error('Choose a saved JS, TS, Python, C, C++, Java or Go file.');
    }
}
export const templates: Record<string, Record<string,string>> = {
    Node: { 'index.js': "console.log('Hello from NEXCODE');\n", 'package.json': JSON.stringify({ private: true, scripts: { start:'node index.js',test:'node --test' } },null,2) },
    Python: { 'main.py': 'print("Hello from NEXCODE")\n' },
    Java: { 'Main.java': 'class Main { public static void main(String[] args) { System.out.println("Hello"); } }\n' },
    C: { 'main.c': '#include <stdio.h>\nint main(void) { puts("Hello"); return 0; }\n' },
    'C++': { 'main.cpp': '#include <iostream>\nint main() { std::cout << "Hello"; }\n' },
    Web: { 'index.html': '<!doctype html><html lang="en"><title>My site</title><h1>Hello</h1></html>\n' }
};

export function firstConflict(text: string) {
    const lines = text.split(/(?<=\n)/);
    const start = lines.findIndex(line => /^<<<<<<<(?:\s|$)/.test(line));
    if (start < 0) return;
    let base = -1, middle = -1;
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i].trimEnd();
        if (line.startsWith('<<<<<<<')) throw new Error('Review nested conflict markers manually.');
        if (line.startsWith('|||||||') && middle < 0) base = i;
        if (line === '=======') {
            if (middle !== -1) throw new Error('Ambiguous conflict markers.');
            middle = i;
        }
        if (/^>>>>>>>(?:\s|$)/.test(line)) {
            if (middle < 0) break;
            return { start: start + 1, end: i + 1, ours: lines.slice(start + 1, base < 0 ? middle : base).join(''),
                theirs: lines.slice(middle + 1, i).join('') };
        }
    }
    throw new Error('Incomplete conflict markers.');
}

export function wslPath(distro: string, folder: string): string {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(distro) || distro.endsWith('.') ||
        !folder.startsWith('/') || folder.length > 1024 ||
        folder.slice(1).split('/').some(part => !part || part === '.' || part === '..' || /[. ]$|[\\:*?"<>|\x00-\x1f]/.test(part)))
        throw new Error('Enter a WSL distribution and absolute Linux folder such as /home/user/project.');
    return 'file://wsl.localhost/' + distro + '/' + folder.slice(1).split('/').map(encodeURIComponent).join('/');
}
