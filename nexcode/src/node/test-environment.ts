// Tests execute as the current OS user; environment filtering is not a sandbox.
// Keep only runtime discovery, OS paths and locale. Never inherit arbitrary
// provider tokens, CI secrets, proxy credentials or Node injection options.
const runtimeKeys = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
    'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
    'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ'
]);

export function createTestEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return Object.fromEntries(Object.entries(source).filter(([key, value]) =>
        typeof value === 'string' && runtimeKeys.has(key.toUpperCase())));
}
