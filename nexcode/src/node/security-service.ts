import { readNetworkMode } from './managed-network';
import { SecurityAuditTrail } from './security-audit';
import { inject, injectable, optional } from '@theia/core/shared/inversify';
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { SecretFinding, SecurityService } from '../common/security-service';

@injectable()
export class SecurityServiceImpl implements SecurityService {
    constructor(@inject(SecurityAuditTrail) @optional() private readonly audit?: SecurityAuditTrail) {}

    managedNetworkMode() {
        return readNetworkMode();
    }

    async scanSecrets(workspacePath: string): Promise<SecretFinding[]> {
        if (!isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        const root = normalize(resolve(workspacePath));
        const findings: SecretFinding[] = [];
        const id = this.audit?.operationId();
        if (id) await this.audit!.record(id, 'secret-scan', 'started');
        try {
            await this.walk(root, root, findings);
        } catch (error) {
            if (id) await this.audit!.record(id, 'secret-scan', 'failed').catch(() => console.warn('Could not record scan outcome.'));
            throw error;
        }
        if (id) await this.audit!.record(id, 'secret-scan', 'succeeded').catch(() => console.warn('Could not record scan outcome.'));
        return findings.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);
    }

    private async walk(root: string, directory: string, findings: SecretFinding[]): Promise<void> {
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.name === '.git' || entry.name === '.nexcode' || entry.name === 'node_modules') {
                continue;
            }
            const target = join(directory, entry.name);
            if (entry.isDirectory()) {
                await this.walk(root, target, findings);
            } else if (entry.isFile()) {
                const info = await stat(target);
                if (info.size > 2 * 1024 * 1024) {
                    continue;
                }
                const content = await readFile(target, 'utf8');
                const rules: Array<[SecretFinding['rule'], RegExp]> = [
                    ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
                    ['api-key', /\b(?:api[_-]?key|token)\b\s*[:=]\s*["']?[A-Za-z0-9_.-]{16,}/i],
                    ['password', /\b(?:password|passwd|pwd)\b\s*[:=]\s*["'][^"']{8,}["']/i]
                ];
                content.split(/\r?\n/).forEach((line, index) => {
                    for (const [rule, pattern] of rules) {
                        if (pattern.test(line)) {
                            findings.push({
                                file: relative(root, target).replace(/\\/g, '/'),
                                line: index + 1,
                                rule
                            });
                            break;
                        }
                    }
                });
            }
        }
    }
}
