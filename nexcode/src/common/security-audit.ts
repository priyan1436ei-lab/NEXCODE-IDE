export const securityAuditPath = '/services/nexcode/security-audit';
export const SecurityAuditReader = Symbol('SecurityAuditReader');
export type AuditAction = 'agent-edit' | 'secret-scan';
export type AuditOutcome = 'started' | 'succeeded' | 'rejected' | 'failed';
export interface SecurityAuditEvent {
    timestamp: string;
    operationId: string;
    action: AuditAction;
    outcome: AuditOutcome;
}
export interface SecurityAuditReader {
    recent(): Promise<SecurityAuditEvent[]>;
}
