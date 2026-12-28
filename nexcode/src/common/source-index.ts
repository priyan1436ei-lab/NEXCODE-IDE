import { safeSourcePath } from './language-analysis';

const maxFiles = 1024;
const maxBytes = 12 * 1024 * 1024;
const readWidth = 4;
const extensions = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'] as const;

// Count UTF-8 bytes without allocating a buffer the size of each source file.
// encodeInto consumes whole code points, even when an emoji crosses the boundary.
function utf8Bytes(text: string, encoder: TextEncoder, buffer: Uint8Array): number {
    let bytes = 0;
    let offset = 0;
    while (offset < text.length) {
        const { read, written } = encoder.encodeInto(text.slice(offset), buffer);
        offset += read;
        bytes += written;
    }
    return bytes;
}

// A scan can retain 12 MiB of text or 250,000 paths. Keep only the two
// most recently used roots. Active callers keep their own scan promises.
export class ProjectScanCache<T> {
    private readonly roots = new Map<string, Promise<T>>();
    private idle?: ReturnType<typeof setTimeout>;
    clear(): void {
        clearTimeout(this.idle);
        this.idle = undefined;
        this.roots.clear();
    }
    resolve(key: string, scan: () => Promise<T>): Promise<T> {
        const value = this.roots.get(key) ?? scan();
        this.roots.delete(key);
        this.roots.set(key, value);
        if (this.roots.size > 2) this.roots.delete(this.roots.keys().next().value!);
        clearTimeout(this.idle);
        this.idle = setTimeout(() => this.clear(), 60000);
        return value;
    }
    remove(key: string, value: Promise<T>): void {
        if (this.roots.get(key) === value) this.roots.delete(key);
        if (!this.roots.size) this.clear();
    }
}

export class SourceIndex {
    readonly paths = new Map<string, number>();
    bytes = 0;
    add(path: string, size: number): void {
        if (!safeSourcePath(path) || this.paths.has(path)) return;
        this.paths.set(path, size);
        this.bytes += size;
    }
    get large(): boolean { return this.paths.size > maxFiles || this.bytes > maxBytes; }
    // Only resolve literal relative imports to files already found by the workspace scan.
    dependencies(path: string, text: string): string[] {
        const results = new Set<string>();
        const imports = /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/g;
        const base = path.split('/');
        base.pop();
        let match: RegExpExecArray | null;
        while ((match = imports.exec(text))) {
            const parts = base.slice();
            let valid = true;
            for (const part of match[1].split('/')) {
                if (part === '..') { if (!parts.pop()) { valid = false; break; } }
                else if (part !== '.') parts.push(part);
            }
            if (!valid) continue;
            const key = parts.join('/');
            const stem = key.replace(/\.jsx?$/, '');
            // Most imports resolve on the first probe. Avoid building 15 candidates per edge.
            const found = this.probe(stem) ?? (this.paths.has(key) ? key : this.probe(key + '/index'));
            if (found) results.add(found);
        }
        return [...results];
    }
    private probe(stem: string): string | undefined {
        for (const extension of extensions) {
            const candidate = stem + extension;
            if (this.paths.has(candidate)) return candidate;
        }
        return undefined;
    }
    async snapshot(entry: string, open: Map<string, string>, read: (path: string) => Promise<string>): Promise<Map<string, string>> {
        const files = new Map<string, string>();
        const seen = new Set([entry, ...open.keys()]);
        const queue = [...seen];
        const encoder = new TextEncoder();
        const scratch = new Uint8Array(16 * 1024);
        let bytes = 0;
        const limitError = () => new Error('Active dependency graph exceeds the compiler snapshot limit.');
        for (let cursor = 0; cursor < queue.length;) {
            if (queue.length > maxFiles) throw limitError();
            // Batch adjacent disk reads only. Reserve indexed sizes before dispatch and
            // recheck actual UTF-8 sizes in discovery order, even for stale metadata.
            const start = cursor;
            let remaining = maxBytes - bytes;
            while (cursor < queue.length && cursor - start < readWidth) {
                const path = queue[cursor];
                if (open.has(path)) break;
                const size = this.paths.get(path) ?? Infinity;
                if (size > remaining) {
                    if (cursor === start) throw limitError();
                    break;
                }
                remaining -= size;
                cursor++;
            }
            const texts = cursor === start ? [open.get(queue[cursor++])!] :
                await Promise.all(queue.slice(start, cursor).map(path => read(path)));
            for (const [i, text] of texts.entries()) {
                const path = queue[start + i];
                bytes += utf8Bytes(text, encoder, scratch);
                if (bytes > maxBytes) throw new Error('Active dependency graph exceeds 12 MiB.');
                files.set(path, text);
                for (const dependency of this.dependencies(path, text)) {
                    if (seen.has(dependency)) continue;
                    if (queue.length === maxFiles) throw limitError();
                    seen.add(dependency);
                    queue.push(dependency);
                }
            }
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
