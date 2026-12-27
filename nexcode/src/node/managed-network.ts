import { lstat, readFile } from 'node:fs/promises';
import type { NetworkMode } from '../common/managed-network';

// Deliberately independent of user-controlled environment variables, cwd,
// repository files and browser storage. The RPC never takes a file path.
const location = process.platform === 'win32'
    ? 'C:\\Program Files\\NEXCODE\\network-policy.json'
    : '/etc/nexcode/network-policy.json';

export async function readNetworkMode(file = location): Promise<NetworkMode> {
    let info;
    try {
        info = await lstat(file);
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'unmanaged' : 'deny';
    }
    if (!info.isFile() || info.isSymbolicLink() || info.size > 4096 || info.nlink !== 1) return 'deny';
    try {
        const config: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
        if (config && typeof config === 'object' && Object.keys(config).length === 1 &&
            'mode' in config && config.mode === 'local-only') return 'local-only';
    } catch { /* Invalid, inaccessible or changed while reading. */ }
    return 'deny';
}
