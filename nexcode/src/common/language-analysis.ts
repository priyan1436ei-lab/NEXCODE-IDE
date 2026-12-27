export const LanguageAnalysis = Symbol('LanguageAnalysis');
export const languageAnalysisPath = '/services/nexcode-language-analysis';
export const MAX_LANGUAGE_FILES = 64;
export const MAX_LANGUAGE_BYTES = 1024 * 1024;

export interface SourceSnapshot {
    path: string;
    text: string;
}
export interface LanguageRequest {
    files: SourceSnapshot[];
    entry: string;
    offset?: number;
    project?: boolean;
    config?: string;
    action?: 'completion' | 'hover' | 'definition' | 'references' | 'rename' | 'format' | 'imports' | 'fix';
    newName?: string;
}
export interface LanguageLocation {
    path: string;
    line: number;
    column: number;
}
export interface LanguageResult {
    diagnostics: (LanguageLocation & { code: number; message: string; category: string })[];
    definitions: LanguageLocation[];
    references: LanguageLocation[];
    symbols: (LanguageLocation & { name: string; kind: string })[];
    hover?: string;
    completions: string[];
    truncated: boolean;
    edits?: (LanguageLocation & { endLine: number; endColumn: number; text: string })[];
}
export interface LanguageAnalysis {
    analyze(request: LanguageRequest): Promise<LanguageResult>;
}
export function safeSourcePath(path: string): boolean {
    return typeof path === 'string' && path.length <= 240 && /\.(?:tsx?|jsx?|mjs|cjs)$/i.test(path)
        && path.split('/').every(part => /^[\w.@ -]+$/.test(part) && part !== '.' && part !== '..'
            && !part.endsWith('.') && !part.endsWith(' ') && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
