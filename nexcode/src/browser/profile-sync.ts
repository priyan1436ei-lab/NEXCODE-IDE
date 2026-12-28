import { enforceNetworkMode, NetworkMode } from '../common/managed-network';
import { parseWorkbenchProfile, serializeWorkbenchProfile } from './workbench-profile';

export function profileEndpoint(value: string): string {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('.json'))
        throw new Error('Use an HTTPS .json URL without credentials or query parameters.');
    return url.href;
}

function clean(text: string): string {
    const body = serializeWorkbenchProfile(parseWorkbenchProfile(text));
    if (new TextEncoder().encode(body).length > 24000) throw new Error('Profile exceeds 24 KB.');
    return body;
}

export class ProfileSync {
    constructor(private readonly mode: () => Promise<NetworkMode>) {}
    private version?: { url: string; tag: string };
    async transfer(url: string, token: string, signal: AbortSignal, upload?: string): Promise<string | undefined> {
        url = profileEndpoint(url);
        enforceNetworkMode(await this.mode(), url);
        signal.throwIfAborted();
        const headers = new Headers();
        if (token) headers.set('Authorization', 'Bearer ' + token);
        const put = upload !== undefined;
        if (put) {
            headers.set('Content-Type', 'application/json');
            if (this.version?.url === url) headers.set('If-Match', this.version.tag);
            else headers.set('If-None-Match', '*');
        }
        const res = await fetch(url, { method: put ? 'PUT' : 'GET', headers, signal,
            redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
            body: upload === undefined ? undefined : clean(upload) });
        if (res.status === 412 || res.status === 409) throw new Error('Remote profile changed. Save your draft locally, download and reconcile before uploading.');
        if (!res.ok) throw new Error('Profile sync HTTP ' + res.status);
        const tag = res.headers.get('ETag');
        let draft: string | undefined;
        if (!put) {
            const reader = res.body?.getReader();
            if (!reader) throw new Error('Empty profile.');
            const decoder = new TextDecoder('utf-8', { fatal: true });
            let bytes = 0, text = '';
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if ((bytes += value.byteLength) > 24000) {
                    await reader.cancel();
                    throw new Error('Profile exceeds 24 KB.');
                }
                text += decoder.decode(value, { stream: true });
            }
            draft = clean(text + decoder.decode());
        }
        signal.throwIfAborted();
        this.version = tag && /^"[^"]*"$/.test(tag) ? { url, tag } : undefined;
        return draft;
    }
}
