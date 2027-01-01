export type LanguageSupportStatus = 'builtin' | 'experimental' | 'planned';

export interface LanguageSupportEntry {
    language: string;
    extensions: string[];
    lsp: LanguageSupportStatus;
    dap: LanguageSupportStatus;
    completion: LanguageSupportStatus;
    formatting: LanguageSupportStatus;
}

export const initialLanguageSupport: LanguageSupportEntry[] = [
    {
        language: 'Python',
        extensions: ['.py'],
        lsp: 'experimental',
        dap: 'experimental',
        completion: 'experimental',
        formatting: 'planned'
    },
    {
        language: 'TypeScript',
        extensions: ['.ts', '.tsx'],
        lsp: 'experimental',
        dap: 'planned',
        completion: 'builtin',
        formatting: 'builtin'
    },
    {
        language: 'JavaScript',
        extensions: ['.js', '.jsx', '.mjs', '.cjs'],
        lsp: 'experimental',
        dap: 'planned',
        completion: 'builtin',
        formatting: 'builtin'
    },
    {
        language: 'JSON',
        extensions: ['.json', '.jsonc'],
        lsp: 'planned',
        dap: 'planned',
        completion: 'builtin',
        formatting: 'builtin'
    },
    {
        language: 'Markdown',
        extensions: ['.md', '.markdown'],
        lsp: 'planned',
        dap: 'planned',
        completion: 'planned',
        formatting: 'planned'
    }
];
