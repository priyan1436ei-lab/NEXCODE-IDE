import type * as TS from 'typescript';
import { LanguageRequest, LanguageResult, LanguageLocation } from '../common/language-analysis';

export function configOptions(text?: string): TS.CompilerOptions {
    if (!text) return {};
    if (typeof text !== 'string' || text.length > 262144) throw new Error('Invalid project configuration.');
    const ts: typeof TS = require('typescript');
    const parsed = ts.parseConfigFileTextToJson('tsconfig.json', text);
    if (parsed.error) throw new Error(ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n'));
    const raw = parsed.config?.compilerOptions ?? {};
    // Resolve only within our virtual filesystem. Never execute plugins or read extends.
    const options = ts.convertCompilerOptionsFromJson(raw, '/workspace').options;
    const selected: TS.CompilerOptions = {};
    for (const key of ['strict', 'noImplicitAny', 'strictNullChecks', 'noUnusedLocals', 'noUnusedParameters',
        'allowSyntheticDefaultImports', 'esModuleInterop', 'target', 'jsx', 'paths', 'baseUrl'] as const) {
        if (options[key] !== undefined) Object.assign(selected, { [key]: options[key] });
    }
    if (selected.paths && !selected.baseUrl) selected.baseUrl = '/workspace';
    return selected;
}

export function projectTool(request: LanguageRequest, result: LanguageResult, service: TS.LanguageService, file: string,
    location: (file: string, offset: number) => LanguageLocation | undefined): LanguageResult {
    const ts: typeof TS = require('typescript');
    const pos = request.offset ?? 0;
    const format = { indentSize: 4, tabSize: 4, convertTabsToSpaces: true,
        newLineCharacter: service.getProgram()?.getSourceFile(file)?.text.includes('\r\n') ? '\r\n' : '\n',
        insertSpaceAfterCommaDelimiter: true, insertSpaceBeforeAndAfterBinaryOperators: true };
    const add = (name: string, span: TS.TextSpan, text: string) => {
        const start = location(name, span.start);
        const end = location(name, span.start + span.length);
        if (!start || !end) throw new Error('Edit outside project.');
        (result.edits ??= []).push({ ...start, endLine: end.line, endColumn: end.column, text });
    };
    switch (request.action) {
        case 'completion': {
            const prefix = /[\w$]*$/.exec(service.getProgram()!.getSourceFile(file)!.text.slice(0, pos))![0].toLowerCase();
            result.completions = (service.getCompletionsAtPosition(file, pos, { includeCompletionsForModuleExports: true })?.entries ?? [])
                .filter(item => item.name.toLowerCase().startsWith(prefix)).slice(0, 250).map(item => item.name);
            break;
        }
        case 'hover': {
            const info = service.getQuickInfoAtPosition(file, pos);
            if (info) result.hover = ts.displayPartsToString(info.displayParts) + '\n' + ts.displayPartsToString(info.documentation);
            break;
        }
        case 'definition':
        case 'references': {
            const items = request.action === 'definition' ? service.getDefinitionAtPosition(file, pos) : service.getReferencesAtPosition(file, pos);
            for (const item of items ?? []) {
                const point = location(item.fileName, item.textSpan.start);
                if (point) (request.action === 'definition' ? result.definitions : result.references).push(point);
            }
            break;
        }
        case 'rename': {
            const name = request.newName;
            if (!name || !/^[A-Za-z_$][\w$]*$/.test(name) ||
                ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, name).scan() !== ts.SyntaxKind.Identifier)
                throw new Error('Invalid identifier.');
            const info = service.getRenameInfo(file, pos, { allowRenameOfImportPath: false });
            if (!info.canRename || info.fileToRename) throw new Error('Cannot rename this symbol.');
            for (const item of service.findRenameLocations(file, pos, false, false, false) ?? [])
                add(item.fileName, item.textSpan, (item.prefixText ?? '') + name + (item.suffixText ?? ''));
            break;
        }
        case 'format':
            for (const item of service.getFormattingEditsForDocument(file, format)) add(file, item.span, item.newText);
            break;
        case 'imports':
        case 'fix': {
            const scope = { type: 'file' as const, fileName: file };
            const changes = request.action === 'imports' ? service.organizeImports(scope, format, {})
                : service.getCombinedCodeFix(scope, 'fixMissingImport', format, {}).changes;
            for (const change of changes) for (const item of change.textChanges) add(change.fileName, item.span, item.newText);
            break;
        }
        default: throw new Error('Invalid project operation.');
    }
    return result;
}
