const SECRET_HEADER = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token)$/i;

export function validateApiRequest(url: string, headers: Record<string, string>): URL {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
        throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol === 'http:' && !loopback && Object.keys(headers).some(name => SECRET_HEADER.test(name))) {
        throw new Error('Sensitive headers require HTTPS except on loopback endpoints.');
    }
    return parsed;
}

export async function readBoundedResponse(response: Response, maximumBytes = 2 * 1024 * 1024): Promise<string> {
    if (!response.body) {
        return '';
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    try {
        for (;;) {
            const next = await reader.read();
            if (next.done) {
                return text + decoder.decode();
            }
            size += next.value.byteLength;
            if (size > maximumBytes) {
                await reader.cancel();
                throw new Error('Response exceeds the 2 MiB inspection limit.');
            }
            text += decoder.decode(next.value, { stream: true });
        }
    } finally {
        reader.releaseLock();
    }
}
