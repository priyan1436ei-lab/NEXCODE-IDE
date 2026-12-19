export function getProjectNameValidationError(name: string): string | undefined {
    if (name.length === 0 || name.trim().length === 0) {
        return 'Enter a project name.';
    }
    if (name !== name.trim()) {
        return 'Project names cannot start or end with whitespace.';
    }
    if (name.length > 255) {
        return 'Project names cannot exceed 255 characters.';
    }
    if (name === '.' || name === '..') {
        return 'Choose a name other than "." or "..".';
    }
    if (/[\u0000-\u001f<>:"/\\|?*]/.test(name) || /[. ]$/.test(name)) {
        return 'Use a folder name without path separators, reserved characters, or a trailing dot or space.';
    }
    if (/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(name)) {
        return 'That name is reserved by Windows.';
    }
    return undefined;
}
