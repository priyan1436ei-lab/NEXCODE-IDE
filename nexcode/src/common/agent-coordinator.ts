import { AIProviderHttpError, type ProviderTokenUsage } from './ai-provider-client';

export const MAX_AGENT_TASK_LENGTH = 20_000;
export const MAX_AGENT_CONTEXT_BYTES = 32 * 1024;
export const coordinatedAgentRoles = ['architect', 'developer', 'testing', 'security', 'reviewer'] as const;
export type CoordinatedAgentRole = typeof coordinatedAgentRoles[number];

export interface AgentSourceContext {
    path: string;
    content: string;
}

export function isProtectedAgentContextPath(path: string): boolean {
    return path.split(/[\\/]/).some(segment =>
        /^(?:\.git|\.nexcode|node_modules|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.netrc|credentials(?:\..*)?|secrets?|.*\.(?:pem|key|pfx|p12|kdbx))$/i.test(segment));
}

export function validateAgentSourceContext(content: string): string | undefined {
    if (new TextEncoder().encode(content).byteLength > MAX_AGENT_CONTEXT_BYTES) {
        return `Active editor context exceeds the ${MAX_AGENT_CONTEXT_BYTES}-byte limit.`;
    }
    return undefined;
}

export function validateAgentTask(task: string): string | undefined {
    if (!task.trim()) {
        return 'Enter an Agent task.';
    }
    if (task.length > MAX_AGENT_TASK_LENGTH) {
        return `Agent tasks are limited to ${MAX_AGENT_TASK_LENGTH} characters.`;
    }
    return undefined;
}

export function canResumeCoordinatedPlan(error: unknown): boolean {
    return !(error instanceof AIProviderHttpError) || error.retryable;
}

export const coordinatedAgentRoleNames: Record<CoordinatedAgentRole, string> = {
    architect: 'Architect',
    developer: 'Developer',
    testing: 'Testing',
    security: 'Security',
    reviewer: 'Reviewer'
};

export interface CoordinatedPlanContext {
    sessionKey: string;
    provider: string;
    endpoint: string;
    model: string;
    task: string;
    sourcePath?: string;
    sourceContent?: string;
}

export interface CoordinatedRoleResult {
    role: CoordinatedAgentRole;
    summary: string;
    findings: string[];
    risks: string[];
    nextSteps: string[];
    usage?: ProviderTokenUsage;
}

export function sumCompleteProviderUsage(
    usages: readonly (ProviderTokenUsage | undefined)[]
): ProviderTokenUsage | undefined {
    if (!usages.length || usages.some(usage => usage === undefined)) return undefined;
    const complete = usages.filter((usage): usage is ProviderTokenUsage => usage !== undefined);
    const sum = (field: keyof ProviderTokenUsage): number | undefined => {
        let total = 0;
        for (const usage of complete) {
            const value = usage[field];
            if (value === undefined || !Number.isSafeInteger(value) || value < 0) return undefined;
            total += value;
            if (!Number.isSafeInteger(total)) return undefined;
        }
        return total;
    };
    const inputTokens = sum('inputTokens');
    const outputTokens = sum('outputTokens');
    const totalTokens = sum('totalTokens')
        ?? (inputTokens !== undefined && outputTokens !== undefined
            ? inputTokens + outputTokens
            : undefined);
    return inputTokens === undefined && outputTokens === undefined && totalTokens === undefined
        ? undefined
        : {
            ...(inputTokens === undefined ? {} : { inputTokens }),
            ...(outputTokens === undefined ? {} : { outputTokens }),
            ...(totalTokens === undefined || !Number.isSafeInteger(totalTokens) ? {} : { totalTokens })
        };
}

export interface CoordinatedPlanProgress extends CoordinatedPlanContext {
    results: CoordinatedRoleResult[];
}

export function matchesCoordinatedPlanContext(
    progress: CoordinatedPlanProgress | undefined,
    context: CoordinatedPlanContext
): progress is CoordinatedPlanProgress {
    return progress !== undefined
        && progress.sessionKey === context.sessionKey
        && progress.provider === context.provider
        && progress.endpoint === context.endpoint
        && progress.model === context.model
        && progress.task === context.task
        && progress.sourcePath === context.sourcePath
        && progress.sourceContent === context.sourceContent;
}

export function parseCoordinatedRoleOutput(role: CoordinatedAgentRole, content: string): Omit<CoordinatedRoleResult, 'usage'> {
    let value: unknown;
    try {
        value = JSON.parse(content);
    } catch (error) {
        if (error instanceof SyntaxError) {
            throw new Error(`${coordinatedAgentRoleNames[role]} returned invalid JSON.`);
        }
        throw error;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${coordinatedAgentRoleNames[role]} returned an invalid result.`);
    }
    const record = value as Record<string, unknown>;
    const keys = ['schemaVersion', 'summary', 'findings', 'risks', 'nextSteps'];
    const validList = (items: unknown): items is string[] => Array.isArray(items)
        && items.length <= 8
        && items.every(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 2000);
    if (Object.keys(record).length !== keys.length || keys.some(key => !(key in record))
        || record.schemaVersion !== 1
        || typeof record.summary !== 'string' || record.summary.trim().length === 0 || record.summary.length > 2000
        || !validList(record.findings) || !validList(record.risks) || !validList(record.nextSteps)) {
        throw new Error(`${coordinatedAgentRoleNames[role]} returned an invalid result.`);
    }
    return {
        role,
        summary: record.summary.trim(),
        findings: record.findings.map(item => item.trim()),
        risks: record.risks.map(item => item.trim()),
        nextSteps: record.nextSteps.map(item => item.trim())
    };
}

export function formatCoordinatedRoleResult(result: CoordinatedRoleResult): string {
    const section = (title: string, items: string[]): string | undefined =>
        items.length ? `${title}:\n${items.map(item => `- ${item}`).join('\n')}` : undefined;
    const details = [
        result.summary,
        section('Findings', result.findings),
        section('Risks', result.risks),
        section('Next steps', result.nextSteps)
    ].filter((value): value is string => value !== undefined);
    return `${coordinatedAgentRoleNames[result.role]}\n${details.join('\n\n')}\n\n`;
}
