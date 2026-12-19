export const securityServicePath = '/services/nexcode/security';
export const SecurityService = Symbol('SecurityService');

export interface SecretFinding {
    file: string;
    line: number;
    rule: 'private-key' | 'api-key' | 'password';
}

export interface SecurityService {
    scanSecrets(workspacePath: string): Promise<SecretFinding[]>;
}
