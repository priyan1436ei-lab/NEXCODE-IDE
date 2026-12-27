import type * as TS from 'typescript';

/** Extract syntactic module references without evaluating workspace code.
 * Calls to require() are heuristic: a local name can shadow the runtime loader.
 */
export function relativeImports(content: string, fileName: string): string[] {
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(fileName)) {
        return [];
    }
    // Leave compiler initialization off the dashboard and welcome paths.
    const ts: typeof TS = require('typescript');
    const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
    const specifiers = new Set<string>();
    const add = (node: TS.Node | undefined): void => {
        if (node && ts.isStringLiteralLike(node) && /^\.\.?\//.test(node.text)) {
            specifiers.add(node.text);
        }
    };
    const visit = (node: TS.Node): void => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            add(node.moduleSpecifier);
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
            add(node.moduleReference.expression);
        } else if (ts.isCallExpression(node) && node.arguments.length === 1
            && (node.expression.kind === ts.SyntaxKind.ImportKeyword
                || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
            add(node.arguments[0]);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return [...specifiers];
}

export function resolveRelativeImport(fromFile: string, specifier: string): string | undefined {
    if (specifier.includes('\\') || !/^\.\.?\//.test(specifier)) {
        return undefined;
    }
    const segments = fromFile.split('/');
    segments.pop();
    for (const segment of specifier.split('/')) {
        if (!segment || segment === '.') {
            continue;
        }
        if (segment === '..') {
            if (segments.length === 0) {
                return undefined;
            }
            segments.pop();
            continue;
        }
        if (segment.includes(':') || segment.includes('\0') || /[. ]$/.test(segment)) {
            return undefined;
        }
        segments.push(segment);
    }
    if (segments.length === 0 || segments.some(segment => ['.git', '.nexcode', 'node_modules'].includes(segment.toLowerCase()))) {
        return undefined;
    }
    return segments.join('/');
}
