export type NetworkMode = 'deny' | 'local-only' | 'unmanaged';

// Check the final URL, not a provider label or a string prefix. Managed clients
// must use numeric loopback so no host resolver is involved.
export function enforceNetworkMode(mode: NetworkMode, url: string): void {
    if (mode === 'unmanaged') return;
    if (mode === 'local-only') {
        const target = new URL(url);
        if ((target.protocol === 'http:' || target.protocol === 'https:') &&
            !target.username && !target.password &&
            (target.hostname === '127.0.0.1' || target.hostname === '[::1]')) return;
        throw new Error('Administrator policy permits only 127.0.0.1 or [::1]. Use a local endpoint.');
    }
    throw new Error('Administrator policy blocks Agent, Models and API requests.');
}

export function allowWorkbenchRequest(raw: string): boolean {
    try {
        const url = new URL(raw);
        if (!['http:', 'https:', 'ws:', 'wss:', 'ftp:'].includes(url.protocol)) return true;
        return ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) && !url.username && !url.password;
    } catch { return false; }
}
