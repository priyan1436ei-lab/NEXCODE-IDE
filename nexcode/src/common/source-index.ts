import { safeSourcePath } from './language-analysis';

export class SourceIndex {
    readonly paths = new Map<string, number>();
    bytes = 0;
    add(path: string, size: number): void {
        if (!safeSourcePath(path) || this.paths.has(path)) return;
        this.paths.set(path, size);
        this.bytes += size;
    }
    get large(): boolean { return this.paths.size > 1024 || this.bytes > 12582912; }
    // Only resolve literal relative imports to files already found by the workspace scan.
    dependencies(path: string, text: string): string[] {
        const results = new Set<string>();
        const imports = /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g;
        let match: RegExpExecArray | null;
        while ((match = imports.exec(text))) {
            const parts = path.split('/').slice(0, -1);
            let valid = true;
            for (const part of match[1].split('/')) {
                if (part === '..') { if (!parts.pop()) { valid = false; break; } }
                else if (part !== '.') parts.push(part);
            }
            if (!valid) continue;
            const key = parts.join('/');
            const stem = key.replace(/\.jsx?$/, '');
            const extensions = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'];
            const found = [...extensions.map(ext => stem + ext), key, ...extensions.map(ext => key + '/index' + ext)]
                .find(candidate => this.paths.has(candidate));
            if (found) results.add(found);
        }
        return [...results];
    }
    async snapshot(entry: string, open: Map<string, string>, read: (path: string) => Promise<string>): Promise<Map<string, string>> {
        const files = new Map<string, string>();
        const queue = new Set([entry, ...open.keys()]);
        let bytes = 0;
        for (const path of queue) {
            if (files.size >= 1024 || (!open.has(path) && (this.paths.get(path) ?? Infinity) > 12582912 - bytes))
                throw new Error('Active dependency graph exceeds the compiler snapshot limit.');
            const text = open.get(path) ?? await read(path);
            bytes += new TextEncoder().encode(text).length;
            if (bytes > 12582912) throw new Error('Active dependency graph exceeds 12 MiB.');
            files.set(path, text);
            for (const dependency of this.dependencies(path, text)) queue.add(dependency);
        }
        return files;
    }
}

// Compare editor membership as well as text. Closing a dirty document must invalidate its overlay.
export function sameOverlay(before: ReadonlyMap<string,string>, now: ReadonlyMap<string,string>): boolean {
    if (before.size !== now.size) return false;
    for (const [path, text] of before) if (now.get(path) !== text) return false;
    return true;
}

export async function verifyRenameTargets(paths: string[], snapshot: ReadonlyMap<string,string>,
    read: (path: string) => Promise<string>): Promise<void> {
    for (const path of new Set(paths)) {
        if (!safeSourcePath(path) || !snapshot.has(path) || await read(path) !== snapshot.get(path))
            throw new Error('Rename cancelled because a target changed. Retry with a fresh project snapshot.');
    }
}
