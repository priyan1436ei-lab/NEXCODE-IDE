import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export function findExecutable(command: string): string | undefined {
    for (const directory of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
        const candidate = join(directory, command + (process.platform === 'win32' ? '.exe' : ''));
        try {
            accessSync(candidate, constants.X_OK);
            if (statSync(candidate).isFile()) return candidate;
        } catch {
            continue;
        }
    }
    return undefined;
}
