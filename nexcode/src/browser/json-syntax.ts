import { languages } from '@theia/monaco-editor-core';

// Monaco ships JSON separately from basic-languages. Avoid loading its worker
// for simple token coloring. A language extension can add schema validation.
for (const id of ['json', 'jsonc']) {
    const comments = id === 'jsonc';
    languages.register({
        id, aliases: [comments ? 'JSON with Comments' : 'JSON'],
        extensions: comments ? ['.jsonc'] : ['.json', '.jsonl', '.ndjson', '.geojson']
    });
    languages.registerTokensProviderFactory(id, {
        create: async () => ({
            tokenizer: {
                root: [
                    [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'key'],
                    [/"(?:[^"\\]|\\.)*"/, 'string'],
                    [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
                    [/\b(?:true|false|null)\b/, 'keyword'],
                    [/\/\/.*$/, comments ? 'comment' : 'invalid'],
                    [/\/\*/, comments ? 'comment' : 'invalid', '@block'],
                    [/[{}\[\],:]/, 'delimiter']
                ],
                block: [[/\*\//, 'comment', '@pop'], [/[^*]+/, 'comment'], [/\*/, 'comment']]
            }
        } as languages.IMonarchLanguage)
    });
}
