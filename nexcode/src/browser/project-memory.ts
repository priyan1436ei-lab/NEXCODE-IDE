import { draftKey, openDrafts, sealDrafts } from './draft-codec';

export const memoryLimit = 16384;
const record = 'project-notes-v1';

function context(workspace: string): string {
    if (!workspace) throw new Error('Missing workspace.');
    return 'nexcode-project-memory-v1:' + workspace;
}

export async function memoryName(workspace: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(context(workspace)));
    return 'nexcode-memory-' + Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('') + '.enc';
}

export async function saveNotes(workspace: string, password: string, text: string): Promise<string> {
    if (!text.trim() || text.length > memoryLimit) throw new Error('Invalid project notes.');
    return sealDrafts(context(workspace), await draftKey(password), [{ path: record, text }]);
}

export async function readNotes(workspace: string, password: string, raw: string): Promise<string> {
    if (raw.length > 150000) throw new Error('Invalid project memory.');
    const drafts = await openDrafts(context(workspace), password, raw);
    if (drafts.length !== 1 || drafts[0].path !== record || !drafts[0].text.trim() || drafts[0].text.length > memoryLimit) {
        throw new Error('Invalid project memory.');
    }
    return drafts[0].text;
}
