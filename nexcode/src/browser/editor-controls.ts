// Only scalar editor options can be edited here. Terminal commands, extension
// configuration and workspace trust never pass through these controls.
type Choice = readonly [value: string, caption: string];
type Control = {
    key: `editor.${string}`;
    label: string;
    fallback: boolean;
    choices?: never;
} | {
    key: `editor.${string}`;
    label: string;
    fallback: string;
    choices: readonly Choice[];
};

const closing: Choice[] = [
    ['languageDefined', 'Follow language'], ['always', 'Always'],
    ['beforeWhitespace', 'Before whitespace'], ['never', 'Never']
];

export const editorControls: readonly Control[] = [
    { key: 'editor.cursorBlinking', label: 'Cursor blinking', fallback: 'blink', choices: [
        ['blink', 'Blink'], ['smooth', 'Smooth'], ['phase', 'Fade'], ['expand', 'Expand'], ['solid', 'Steady']
    ] },
    { key: 'editor.renderLineHighlight', label: 'Active line highlight', fallback: 'line', choices: [
        ['none', 'None'], ['gutter', 'Gutter'], ['line', 'Line'], ['all', 'Line and gutter']
    ] },
    { key: 'editor.multiCursorModifier', label: 'Add cursor with', fallback: 'alt', choices: [
        ['alt', 'Alt + click'], ['ctrlCmd', 'Ctrl / Cmd + click']
    ] },
    { key: 'editor.autoClosingBrackets', label: 'Auto-close brackets', fallback: 'languageDefined', choices: closing },
    { key: 'editor.autoClosingQuotes', label: 'Auto-close quotes', fallback: 'languageDefined', choices: closing },
    { key: 'editor.detectIndentation', label: 'Detect indentation', fallback: true },
    { key: 'editor.guides.indentation', label: 'Indent guides', fallback: true },
    { key: 'editor.bracketPairColorization.enabled', label: 'Color bracket pairs', fallback: true },
    { key: 'editor.selectionHighlight', label: 'Highlight matching selections', fallback: true },
    { key: 'editor.folding', label: 'Code folding', fallback: true },
    { key: 'editor.stickyScroll.enabled', label: 'Sticky scope headers', fallback: true },
    { key: 'editor.scrollBeyondLastLine', label: 'Scroll past last line', fallback: true },
    { key: 'editor.smoothScrolling', label: 'Smooth scrolling', fallback: false },
    { key: 'editor.mouseWheelZoom', label: 'Ctrl + wheel zoom', fallback: false },
    { key: 'editor.multiCursorMergeOverlapping', label: 'Merge overlapping cursors', fallback: true },
    { key: 'editor.linkedEditing', label: 'Linked editing when supported', fallback: false }
];
