// Original NEXCODE palettes: restrained neutral surfaces and blue accents.
// No proprietary icons, window controls, fonts or theme assets.
const slate = {
    surface: '#1D2027', panel: '#242831', elevated: '#2B303A', foreground: '#E9EDF5',
    muted: '#B4BDCD', border: '#414956', accent: '#91BFFF', selection: '#344D70',
    button: '#A9CDFF', buttonText: '#172336', error: '#FFABB1', success: '#8FDCB3',
    syntax: ['#C7A9FF', '#A3DDB0', '#92C7FF', '#F6C88C', '#A5AEC0']
};
const pearl = {
    surface: '#F9FAFC', panel: '#EEF1F6', elevated: '#FFFFFF', foreground: '#222936',
    muted: '#4F5D70', border: '#C5CDD9', accent: '#1358A5', selection: '#D5E5FA',
    button: '#185DA9', buttonText: '#FFFFFF', error: '#A8313C', success: '#16633F',
    syntax: ['#7638A6', '#176541', '#155DA3', '#945017', '#546578']
};
type Palette = typeof slate;
function makeTheme(id: string, label: string, uiTheme: 'vs' | 'vs-dark', p: Palette) {
    return {
        id, label, uiTheme, description: 'NEXCODE native-inspired workspace appearance',
        json: {
            name: label, type: uiTheme === 'vs' ? 'light' : 'dark',
            colors: {
                'foreground': p.foreground, 'descriptionForeground': p.muted,
                'focusBorder': p.accent, 'widget.border': p.border,
                'editor.background': p.surface, 'editor.foreground': p.foreground,
                'editorLineNumber.foreground': p.muted, 'editorLineNumber.activeForeground': p.foreground,
                'editor.selectionBackground': p.selection, 'editor.lineHighlightBackground': p.panel,
                'editorCursor.foreground': p.accent, 'editorWidget.background': p.elevated,
                'editorWidget.border': p.border, 'editorSuggestWidget.background': p.elevated,
                'sideBar.background': p.panel, 'sideBar.foreground': p.foreground, 'sideBar.border': p.border,
                'activityBar.background': p.panel, 'activityBar.foreground': p.accent,
                'activityBar.inactiveForeground': p.muted, 'activityBar.border': p.border,
                'activityBar.activeBorder': p.accent, 'titleBar.activeBackground': p.panel,
                'titleBar.activeForeground': p.foreground, 'titleBar.inactiveBackground': p.surface,
                'titleBar.inactiveForeground': p.muted, 'titleBar.border': p.border,
                'editorGroupHeader.tabsBackground': p.panel, 'tab.activeBackground': p.surface,
                'tab.activeForeground': p.foreground, 'tab.inactiveBackground': p.panel,
                'tab.inactiveForeground': p.muted, 'tab.border': p.border, 'tab.activeBorderTop': p.accent,
                'statusBar.background': p.panel, 'statusBar.foreground': p.foreground,
                'statusBar.border': p.border, 'panel.background': p.surface, 'panel.border': p.border,
                'terminal.background': p.surface, 'terminal.foreground': p.foreground,
                'list.activeSelectionBackground': p.selection, 'list.activeSelectionForeground': p.foreground,
                'list.inactiveSelectionBackground': p.selection, 'list.inactiveSelectionForeground': p.foreground,
                'list.hoverBackground': p.elevated, 'list.hoverForeground': p.foreground,
                'input.background': p.elevated, 'input.foreground': p.foreground, 'input.border': p.border,
                'dropdown.background': p.elevated, 'dropdown.foreground': p.foreground, 'dropdown.border': p.border,
                'button.background': p.button, 'button.foreground': p.buttonText,
                'button.hoverBackground': p.accent, 'button.secondaryBackground': p.elevated,
                'button.secondaryForeground': p.foreground, 'button.secondaryHoverBackground': p.selection,
                'textLink.foreground': p.accent, 'textLink.activeForeground': p.accent,
                'errorForeground': p.error, 'editorError.foreground': p.error,
                'gitDecoration.addedResourceForeground': p.success, 'gitDecoration.deletedResourceForeground': p.error,
                'quickInput.background': p.elevated, 'quickInput.foreground': p.foreground,
                'menu.background': p.elevated, 'menu.foreground': p.foreground, 'menu.border': p.border
            },
            tokenColors: [
                { scope: ['keyword', 'storage'], settings: { foreground: p.syntax[0] } },
                { scope: ['string'], settings: { foreground: p.syntax[1] } },
                { scope: ['entity.name.function', 'support.function', 'entity.name.type'], settings: { foreground: p.syntax[2] } },
                { scope: ['constant.numeric', 'constant.language'], settings: { foreground: p.syntax[3] } },
                { scope: ['comment'], settings: { foreground: p.syntax[4], fontStyle: 'italic' } }
            ]
        }
    };
}
export const nexcodeThemes = [
    makeTheme('nexcode-slate', 'NEXCODE Slate', 'vs-dark', slate),
    makeTheme('nexcode-pearl', 'NEXCODE Pearl', 'vs', pearl)
];
export const themeOptions = [
    ...nexcodeThemes.map(({ id, label }) => ({ id, label })),
    { id: 'theia-dark', label: 'Dark' },
    { id: 'theia-light', label: 'Light' },
    { id: 'hc-theia', label: 'High Contrast' }
];
