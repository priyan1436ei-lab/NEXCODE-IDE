const encoder = new TextEncoder();
function encode(bytes: Uint8Array): string {
    let value = '';
    for (let i = 0; i < bytes.length; i += 8192) value += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(value);
}
function decode(value: string) {
    return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}
export async function draftKey(password: string, salt = encode(crypto.getRandomValues(new Uint8Array(16)))) {
    if (password.length < 12 || decode(salt).length !== 16) throw new Error('Invalid passphrase or salt');
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: decode(salt), iterations: 600000, hash: 'SHA-256' },
        material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    return { key, salt };
}
type Point = { line: number; character: number };
// Optional v1 fields stay in the authenticated ciphertext. Older snapshots contain only path and text.
export type Draft = {
    path: string;
    text: string;
    active?: boolean;
    selection?: { start: Point; end: Point };
};

// Monaco can report the anchor after the cursor for a backwards selection.
export function draftRange(range: Draft['selection']): Draft['selection'] {
    if (!range?.start || !range.end) return undefined;
    const copy = ({ line, character }: Point): Point => ({ line, character });
    const start = copy(range.start);
    const end = copy(range.end);
    return start.line > end.line || (start.line === end.line && start.character > end.character)
        ? { start: end, end: start } : { start, end };
}

function validDraft(draft: Draft): boolean {
    if (typeof draft?.path !== 'string' || typeof draft.text !== 'string' ||
        (draft.active !== undefined && typeof draft.active !== 'boolean')) return false;
    if (draft.selection === undefined) return true;
    const valid = (point: Point) => Number.isSafeInteger(point?.line) && point.line >= 0 &&
        Number.isSafeInteger(point.character) && point.character >= 0 && point.line + point.character <= draft.text.length;
    const { start, end } = draft.selection ?? {};
    return valid(start) && valid(end) && (start.line < end.line ||
        (start.line === end.line && start.character <= end.character));
}

function validSnapshot(files: Draft[]): boolean {
    return Array.isArray(files) && files.length > 0 && files.length <= 32 &&
        files.every(validDraft) && files.filter(f => f.active).length <= 1;
}

// Theia activates each newly opened tab. Finish with the previous active editor.
export function restoreOrder(files: Draft[]): Draft[] {
    const active = files.find(f => f.active);
    return active ? [...files.filter(f => f !== active), active] : files;
}

export async function sealDrafts(workspace: string, vault: Awaited<ReturnType<typeof draftKey>>, files: Draft[]) {
    if (!workspace || !validSnapshot(files)) throw new Error('Invalid snapshot');
    const data = encoder.encode(JSON.stringify(files));
    if (data.length > 1048576) throw new Error('Snapshot exceeds limits');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(workspace) }, vault.key, data);
    return JSON.stringify({ version: 1, salt: vault.salt, iv: encode(iv), body: encode(new Uint8Array(body)) });
}
export async function openDrafts(workspace: string, password: string, raw: string): Promise<Draft[]> {
    if (!workspace || raw.length > 1500000) throw new Error('Invalid recovery data');
    const { version, salt, iv, body } = JSON.parse(raw);
    if (version !== 1 || typeof salt !== 'string' || decode(iv).length !== 12) throw new Error('Invalid format');
    const { key } = await draftKey(password, salt);
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(iv), additionalData: encoder.encode(workspace) }, key, decode(body));
    const files = JSON.parse(new TextDecoder().decode(data));
    if (!validSnapshot(files)) throw new Error('Invalid snapshot');
    return files;
}
