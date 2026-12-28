export interface TraceFrame { path: string; line: number; column: number; }
export interface TraceReport { category: string; hint: string; frames: TraceFrame[]; }

const guidance: [RegExp, string, string][] = [
    [/\b(?:TS2307|CS0246|C1083)\b/, 'Missing dependency', 'Check include paths, module resolution and references in the active build configuration.'],
    [/\b(?:TS2322|TS2345|CS0029|CS1503|C2664)\b/, 'Type mismatch', 'Compare the supplied value with the target type or parameter at the reported location.'],
    [/\b(?:ModuleNotFoundError|ImportError|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND)\b/, 'Missing module', 'Check the import spelling, package manifest and active runtime environment.'],
    [/\b(?:TypeError|AttributeError)\b/, 'Type mismatch', 'Inspect the receiver and arguments at the failing call. Check for missing values or an unexpected return type.'],
    [/\b(?:ReferenceError|NameError)\b/, 'Unknown name', 'Check the symbol spelling, scope and imports before the first use.'],
    [/\b(?:SyntaxError|IndentationError)\b/, 'Syntax error', 'Check delimiters, indentation and the preceding line.'],
    [/\b(?:RangeError|RecursionError)\b/, 'Range or recursion', 'Check index bounds and whether recursive calls reach a stopping condition.'],
    [/\b(?:KeyError|IndexError)\b/, 'Missing entry', 'Verify the collection shape and the requested key or index.'],
    [/\b(?:ENOENT|FileNotFoundError)\b/, 'Missing file', 'Check the working directory and the path at the first project call.'],
    [/\b(?:PermissionError|EACCES|EPERM)\b/, 'Access denied', 'Check the intended file and account permissions before retrying.']
];

// Absolute paths are accepted only beneath this exact root. Reject URL schemes,
// traversal, hidden metadata, alternate streams and Windows device names.
function workspacePath(raw: string, root: string): string | undefined {
    let path = raw.replace(/\\/g, '/');
    if (path.startsWith('file:///')) path = path.slice(7).replace(/%20/g, ' ');
    path = path.replace(/^\/([a-z]:\/)/i, '$1');
    root = root.replace(/\\/g, '/').replace(/^\/([a-z]:\/)/i, '$1').replace(/\/+$/, '') + '/';
    if (/^(?:\/|[a-z]:\/)/i.test(path)) {
        const match = /^[a-z]:\//i.test(root) ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);
        if (!match || path.startsWith('//')) return;
        path = path.slice(root.length);
    }
    path = path.replace(/^\.\//, '');
    if (path.length > 240 || !/\.(?:[cm]?[jt]sx?|pyw?|rs|go|c|cc|cpp|cxx|h|hh|hpp|hxx|cs|java)$/i.test(path)) return;
    if (path.split('/').some(part => !/^[\p{L}\p{M}\p{N}_@-][\p{L}\p{M}\p{N}_.@ ()-]*$/u.test(part)
        || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) return;
    return path;
}

export function analyzeTrace(source: string, root: string): TraceReport {
    if (!root || !source.trim() || source.length > 65536) throw new Error('Paste a trace of 1–65,536 characters.');
    const frames: TraceFrame[] = [];
    const seen = new Set<string>();
    for (const raw of source.split(/\r?\n/)) {
        if (raw.length > 1024) continue;
        // Strip terminal color codes only, without interpreting terminal commands.
        const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
        // All patterns return [match, path, line, optional column]. Do not resolve
        // bare class names or search the disk for a best-guess matching file.
        const location = /^File "([^"]+)", line (\d{1,7})(?:,.*)?$/.exec(line)
            ?? /^at (?:async )?[^()]+ \((.+):(\d{1,7}):(\d{1,7})\)$/.exec(line)
            ?? /^at (?:async )?(.+):(\d{1,7}):(\d{1,7})$/.exec(line)
            ?? /^(.+\.(?:[cm]?[jt]sx?|c|cc|cpp|cxx|h|hh|hpp|hxx|cs))\((\d{1,7})(?:,(\d{1,7}))?\)\s*:\s*(?:fatal error|error|warning) (?:TS|C|CS)\d+\s*:/i.exec(line)
            ?? /^(.+\.[cm]?[jt]sx?):(\d{1,7}):(\d{1,7})\s+-\s+(?:error|warning) TS\d+:/i.exec(line)
            ?? /^(.+\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|java)):(\d{1,7})(?::(\d{1,7}))?:\s*(?:fatal error|error|warning|note):/i.exec(line)
            ?? /^-->\s+(.+\.rs):(\d{1,7}):(\d{1,7})$/.exec(line)
            ?? /^(.+\.go):(\d{1,7})(?: \+0x[\da-f]+)?$/i.exec(line);
        if (!location) continue;
        const path = workspacePath(location[1], root);
        const row = Number(location[2]);
        const column = Number(location[3] ?? 1);
        if (!path || !row || !column) continue;
        const key = path + ':' + row + ':' + column;
        if (seen.has(key)) continue;
        seen.add(key);
        frames.push({ path, line: row, column });
        if (frames.length === 48) break;
    }
    const match = guidance.find(([pattern]) => pattern.test(source));
    return {
        category: match?.[1] ?? 'Stack trace',
        hint: match?.[2] ?? 'Inspect the reported source location. For Python, start with the last application frame.',
        frames
    };
}
