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
    makeTheme('nexcode-glass-midnight', 'NEXCODE Glass Midnight', 'vs-dark', {
        ...slate, surface: '#111622', panel: '#1A2233', elevated: '#242F43', foreground: '#EDF3FF',
        muted: '#B4C3DD', border: '#394764', accent: '#91C9FF', selection: '#30476A',
        button: '#91C9FF', buttonText: '#0B233D',
        syntax: ['#C8AEFF', '#90E1CB', '#8BD3FF', '#F7C788', '#95A5BF']
    }),
    makeTheme('nexcode-glass-dawn', 'NEXCODE Glass Dawn', 'vs', {
        ...pearl, surface: '#FBFCFF', panel: '#EDF2FB', elevated: '#FFFFFF', foreground: '#15233D',
        muted: '#495D7A', border: '#BECFE3', accent: '#0758B4', selection: '#D6E7FF',
        button: '#0758B4', buttonText: '#FFFFFF',
        syntax: ['#7934A9', '#146249', '#0757A9', '#944715', '#526481']
    }),
    makeTheme('nexcode-glass-lagoon', 'NEXCODE Glass Lagoon', 'vs-dark', {
        ...slate, surface: '#091C23', panel: '#102931', elevated: '#193840', foreground: '#E2F9F6',
        muted: '#A7C8CC', border: '#31515B', accent: '#70E5DA', selection: '#24515C',
        button: '#70E5DA', buttonText: '#062329',
        syntax: ['#C5A9FF', '#A5E8AC', '#74E4FA', '#FFC783', '#8FB6BC']
    }),
    makeTheme('nexcode-glass-orchid', 'NEXCODE Glass Orchid', 'vs-dark', {
        ...slate, surface: '#1A1529', panel: '#261F39', elevated: '#362C4B', foreground: '#F4EDFF',
        muted: '#CBBEDF', border: '#574669', accent: '#DAC0FF', selection: '#503968',
        button: '#DAC0FF', buttonText: '#261535',
        syntax: ['#F8ACE2', '#99E4CA', '#ACCFFF', '#FFCB8D', '#B7AACA']
    }),
    makeTheme('nexcode-slate', 'NEXCODE Slate', 'vs-dark', slate),
    makeTheme('nexcode-pearl', 'NEXCODE Pearl', 'vs', pearl)
];
export const themeOptions = [
    ...nexcodeThemes.map(({ id, label }) => ({ id, label })),
    { id: 'theia-dark', label: 'Dark' },
    { id: 'theia-light', label: 'Light' },
    { id: 'hc-theia', label: 'High Contrast' }
];

export const glassStorageKey = 'nexcode.appearance.glass.v1';
export const glassFields = [
    { key: 'accent', label: 'Glass accent', options: [
        ['blue', 'Ocean blue'], ['violet', 'Iris violet'], ['mint', 'Sea mint'], ['amber', 'Sunset amber']
    ] },
    { key: 'material', label: 'Glass material', options: [
        ['frosted', 'Frosted'], ['clear', 'Clear'], ['solid', 'Solid · no blur']
    ] },
    { key: 'density', label: 'Workspace spacing', options: [
        ['regular', 'Regular'], ['compact', 'Compact'], ['roomy', 'Spacious']
    ] },
    { key: 'depth', label: 'Glass depth', options: [
        ['quiet', 'Quiet · low effects'], ['prism', 'Prism'], ['deep', 'Deep glow']
    ] },
    { key: 'lighting', label: 'Glass lighting', options: [
        ['aurora', 'Aurora'], ['tide', 'Tidal blue'], ['ember', 'Ember'], ['neutral', 'Neutral']
    ] },
    { key: 'shape', label: 'Control shape', options: [
        ['soft', 'Soft'], ['round', 'Rounded'], ['square', 'Square']
    ] },
    { key: 'tabs', label: 'Editor tabs', options: [
        ['pill', 'Floating'], ['classic', 'Classic'], ['line', 'Underline']
    ] },
    { key: 'reflection', label: 'Glass highlights', options: [
        ['soft', 'Soft'], ['bright', 'Bright'], ['flat', 'Off']
    ] },
    { key: 'motion', label: 'Interface motion', options: [
        ['system', 'Follow system'], ['quick', 'Quick'], ['smooth', 'Smooth'], ['reduced', 'Reduced']
    ] },
    { key: 'uiSize', label: 'Panel text size', options: [
        ['13', '13 px'], ['14', '14 px'], ['16', '16 px']
    ] },
    { key: 'agentFace', label: 'Agent typeface', options: [
        ['system', 'System UI'], ['humanist', 'Segoe UI'], ['mono', 'Cascadia Mono'], ['serif', 'Georgia']
    ] },
    { key: 'agentSize', label: 'Agent text size', options: [
        ['12', '12 px'], ['14', '14 px'], ['16', '16 px'], ['18', '18 px'], ['20', '20 px']
    ] },
    { key: 'agentSpacing', label: 'Agent line spacing', options: [
        ['compact', 'Compact'], ['regular', 'Regular'], ['relaxed', 'Relaxed']
    ] }
] as const;
export const defaultGlass = { accent: 'blue', material: 'frosted', density: 'regular', depth: 'prism', lighting: 'aurora', shape: 'soft', tabs: 'pill', reflection: 'soft', motion: 'system', uiSize: '14', agentFace: 'system', agentSize: '14', agentSpacing: 'regular' };
export function loadGlass(): typeof defaultGlass {
    const settings = { ...defaultGlass };
    try {
        const saved = JSON.parse(localStorage.getItem(glassStorageKey) || '{}');
        for (const { key, options } of glassFields) {
            if (options.some(([value]) => value === saved?.[key])) settings[key] = saved[key];
        }
    } catch { /* An invalid or unavailable local store falls back to the defaults. */ }
    return settings;
}
export function applyGlass({ accent, material, density, depth, lighting, shape, tabs, reflection, motion, uiSize, agentFace, agentSize, agentSpacing }: typeof defaultGlass): void {
    Object.assign(document.body.dataset, { nxAccent: accent, nxMaterial: material, nxDensity: density, nxDepth: depth, nxLighting: lighting, nxShape: shape, nxMotion: motion, nxTabs: tabs, nxReflection: reflection,
        nxUiSize: uiSize, nxAgentFace: agentFace, nxAgentSize: agentSize, nxAgentSpacing: agentSpacing });
}
