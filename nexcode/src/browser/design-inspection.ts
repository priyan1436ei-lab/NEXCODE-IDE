export interface PreviewSelection {
    tag: string;
    label: string;
    sourceHint?: string;
}

/** Treat preview messages as display-only, untrusted data. No command or file
 * operation is accepted from another origin. */
export function parsePreviewSelection(value: unknown): PreviewSelection | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }
    const message = value as Record<string, unknown>;
    if (message.type !== 'nexcode:component-selected' || typeof message.tag !== 'string'
        || !/^[a-z][a-z0-9-]{0,63}$/i.test(message.tag)
        || typeof message.label !== 'string' || message.label.length > 240) {
        return undefined;
    }
    const sourceHint = typeof message.sourceHint === 'string' && message.sourceHint.length <= 256
        && message.sourceHint.split('/').every(part => /^[a-z0-9_.-]+$/i.test(part) && part !== '.' && part !== '..'
            && !['.git', '.nexcode', 'node_modules'].includes(part.toLowerCase()) && !/[. ]$/.test(part))
        ? message.sourceHint : undefined;
    return { tag: message.tag.toLowerCase(), label: message.label, ...(sourceHint ? { sourceHint } : {}) };
}
