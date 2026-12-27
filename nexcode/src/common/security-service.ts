import type { NetworkMode } from './managed-network';
export const securityServicePath = '/services/nexcode/security';
export const SecurityService = Symbol('SecurityService');

export interface SecretFinding {
    file: string;
    line: number;
    rule: 'private-key' | 'api-key' | 'password';
}

export interface SecurityService {
    managedNetworkMode(): Promise<NetworkMode>;
    scanSecrets(workspacePath: string): Promise<SecretFinding[]>;
}
