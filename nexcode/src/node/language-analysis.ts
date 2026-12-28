import { projectTool, configOptions } from './project-tools';
import { injectable } from '@theia/core/shared/inversify';
import type * as TS from 'typescript';
import * as path from 'path';
import { LanguageAnalysis, LanguageRequest, LanguageResult, LanguageLocation, MAX_LANGUAGE_BYTES, MAX_LANGUAGE_FILES, safeSourcePath } from '../common/language-analysis';

@injectable()
export class LanguageAnalysisImpl implements LanguageAnalysis {
    private closed = false;
    // Retire this connection immediately, even if its idle timer still has time left.
    dispose(): void {
        this.closed = true;
        this.reset();
    }

    async analyze(request: LanguageRequest): Promise<LanguageResult> {
        if (this.closed) throw new Error('Language analysis connection closed.');
        if (!request || !Array.isArray(request.files) || !request.files.length || request.files.length > (request.project === true ? 1024 : MAX_LANGUAGE_FILES)
            || !safeSourcePath(request.entry)) {
            throw new Error('Provide 1–64 source files and a valid relative entry path.');
        }
        const files = new Map<string, string>();
        const names = new Set<string>();
        let bytes = 0;
        for (const file of request.files) {
            if (!file || !safeSourcePath(file.path) || typeof file.text !== 'string' || names.has(file.path.toLowerCase())) {
                throw new Error('Invalid or duplicate source file.');
            }
            bytes += Buffer.byteLength(file.text);
            if (bytes > (request.project === true ? 12 * MAX_LANGUAGE_BYTES : MAX_LANGUAGE_BYTES)) {
                throw new Error('Source snapshot exceeds 1 MiB.');
            }
            names.add(file.path.toLowerCase());
            files.set('/workspace/' + file.path, file.text);
        }
        const entry = '/workspace/' + request.entry;
        const entryText = files.get(entry);
        if (entryText === undefined || (request.offset !== undefined && (!Number.isInteger(request.offset)
            || request.offset < 0 || request.offset > entryText.length))) {
            throw new Error('Entry file or UTF-16 cursor offset is invalid.');
        }

        const ts: typeof TS = require('typescript');
        if (request.config !== this.config || !this.session?.update(files)) {
            this.reset();
            this.session = this.createSession(files, ts, configOptions(request.config));
            this.config = request.config;
        }
        // Hold one bounded source snapshot per connection, only while checks are active.
        if (this.expiry) {
            this.expiry.refresh();
        } else {
            this.expiry = setTimeout(() => this.reset(), 15000);
            this.expiry.unref();
        }
        const { service } = this.session;
        const location = (name: string, offset: number): LanguageLocation | undefined => {
            if (!files.has(name)) { return undefined; }
            const source = service.getProgram()?.getSourceFile(name);
            if (!source) { return undefined; }
            const point = source.getLineAndCharacterOfPosition(offset);
            return { path: name.slice('/workspace/'.length), line: point.line + 1, column: point.character + 1 };
        };
        try {
            const diagnostics: LanguageResult['diagnostics'] = [];
            const result: LanguageResult = { diagnostics, definitions: [], references: [], symbols: [], completions: [], truncated: false };
            if (request.action) return projectTool(request, result, service, entry, location);
            let truncated = false;
            collect: for (const name of files.keys()) {
                for (const item of [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name)]) {
                    if (diagnostics.length === 500) { truncated = true; break collect; }
                    const point = location(name, item.start ?? 0);
                    if (point) {
                        diagnostics.push({ ...point, code: item.code, category: ts.DiagnosticCategory[item.category],
                            message: ts.flattenDiagnosticMessageText(item.messageText, '\n') });
                    } else { truncated = true; }
                }
            }
            result.truncated = truncated;
            if (request.project) return result;
            for (const file of files.keys()) {
                const stack = [...(service.getNavigationTree(file).childItems ?? [])].reverse();
                while (stack.length) {
                    if (result.symbols.length >= 300) { result.truncated = true; break; }
                    const item = stack.pop()!;
                    const span = item.nameSpan ?? item.spans[0];
                    const point = span && location(file, span.start);
                    if (point) result.symbols.push({ ...point, name: item.text.slice(0, 120), kind: item.kind });
                    if (item.childItems) stack.push(...item.childItems.slice().reverse());
                }
                if (result.symbols.length >= 300) { result.truncated = true; break; }
            }
            if (request.offset !== undefined) {
                const seen = new Set<string>();
                for (const group of service.findReferences(entry, request.offset) ?? []) {
                    for (const ref of group.references) {
                        if (result.references.length >= 500) { result.truncated = true; break; }
                        const point = location(ref.fileName, ref.textSpan.start);
                        const key = ref.fileName + ':' + ref.textSpan.start;
                        if (point && !seen.has(key)) { result.references.push(point); seen.add(key); }
                    }
                }
                for (const definition of service.getDefinitionAtPosition(entry, request.offset) ?? []) {
                    const point = location(definition.fileName, definition.textSpan.start);
                    if (point) { result.definitions.push(point); }
                }
                const info = service.getQuickInfoAtPosition(entry, request.offset);
                if (info) { result.hover = ts.displayPartsToString(info.displayParts); }
                const completions = service.getCompletionsAtPosition(entry, request.offset, {});
                result.completions = (completions?.entries ?? []).slice(0, 100).map(item => item.name);
            }
            return result;
        } catch (error) {
            this.reset();
            throw error;
        }
    }

    private session?: ReturnType<LanguageAnalysisImpl['createSession']>;
    private config?: string;
    private expiry?: NodeJS.Timeout;

    private reset(): void {
        clearTimeout(this.expiry);
        this.expiry = undefined;
        this.config = undefined;
        this.session?.service.dispose();
        this.session = undefined;
    }

    private createSession(files: Map<string, string>, ts: typeof TS, custom: TS.CompilerOptions) {
        const versions = new Map<string, number>();
        // Compiler probes all standard library files on program refresh. Retain the
        // immutable snapshots it already holds instead of reading them from disk
        // on every keystroke. Never share a cache across connections or root lists.
        const snapshots = new Map<string, TS.IScriptSnapshot>();
        const directories = new Set<string>();
        for (const name of files.keys()) {
            for (let slash = name.lastIndexOf('/'); slash > 0; slash = name.lastIndexOf('/', slash - 1)) {
                directories.add(name.slice(0, slash));
            }
        }
        let revision = 1;
        // Only the explicit source snapshot and the bundled compiler's standard library
        // are visible. External dependencies, plugins and arbitrary disk reads are excluded.
        const options: TS.CompilerOptions = {
            target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true,
            allowJs: true, checkJs: true, jsx: ts.JsxEmit.Preserve, noEmit: true,
            types: [], skipLibCheck: true, ...custom
        };
        const libDir = path.dirname(ts.getDefaultLibFilePath(options));
        const read = (name: string): string | undefined => {
            const key = name.replace(/\\/g, '/');
            if (files.has(key)) { return files.get(key); }
            const match = /^\/typescript-lib\/(lib(?:\.[a-z0-9.-]+)?\.d\.ts)$/.exec(key);
            return match ? ts.sys.readFile(path.join(libDir, match[1])) : undefined;
        };
        const host: TS.LanguageServiceHost = {
            getCompilationSettings: () => options,
            getScriptFileNames: () => [...files.keys()],
            getScriptVersion: name => String(versions.get(name) ?? 0),
            getProjectVersion: () => String(revision),
            getScriptSnapshot: name => {
                const cached = snapshots.get(name);
                if (cached) return cached;
                const source = read(name);
                if (source === undefined) return undefined;
                const snapshot = ts.ScriptSnapshot.fromString(source);
                snapshots.set(name, snapshot);
                return snapshot;
            },
            getCurrentDirectory: () => '/workspace',
            getDefaultLibFileName: () => '/typescript-lib/' + ts.getDefaultLibFileName(options),
            fileExists: name => read(name) !== undefined,
            readFile: read,
            directoryExists: name => name === '/' || name === '/typescript-lib'
                || directories.has(name.replace(/\/$/, '')),
            useCaseSensitiveFileNames: () => true
        };
        return {
            service: ts.createLanguageService(host),
            update(next: Map<string, string>): boolean {
                // A changed root list can invalidate previously unresolved imports.
                const roots = [...files.keys()];
                if (roots.length !== next.size || [...next.keys()].some((key, i) => roots[i] !== key)) return false;
                for (const [name, text] of next) {
                    if (files.get(name) !== text) {
                        files.set(name, text);
                        snapshots.delete(name);
                        versions.set(name, ++revision);
                    }
                }
                return true;
            }
        };
    }
}
