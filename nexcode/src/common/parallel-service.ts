export const parallelServicePath = '/services/nexcode/parallel';
export const ParallelService = Symbol('ParallelService');

export interface RealityResult {
    name: string;
    path: string;
    revision: string;
    command: string[];
    environment: {
        nodeVersion: string;
        platform: string;
        architecture: string;
    };
    exitCode: number;
    durationMs: number;
    testSha256?: string;
    stdout: string;
    stderr: string;
}

export interface RealityWorktree {
    name: string;
    path: string;
}

export interface ParallelService {
    createRealities(workspacePath: string, names: string[], testFile: string): Promise<RealityResult[]>;
    compareRealities(workspacePath: string, realityPaths: string[], testFile: string): Promise<RealityResult[]>;
    listRealities(workspacePath: string): Promise<RealityWorktree[]>;
    removeReality(workspacePath: string, realityPath: string): Promise<void>;
}
