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
export type Draft = { path: string; text: string };
export async function sealDrafts(workspace: string, vault: Awaited<ReturnType<typeof draftKey>>, files: Draft[]) {
    const data = encoder.encode(JSON.stringify(files));
    if (!workspace || !files.length || files.length > 32 || data.length > 1048576) throw new Error('Snapshot exceeds limits');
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
    if (!Array.isArray(files) || !files.length || files.length > 32 ||
        files.some(f => typeof f?.path !== 'string' || typeof f.text !== 'string')) throw new Error('Invalid snapshot');
    return files;
}
