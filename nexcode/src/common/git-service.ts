export const gitServicePath = '/services/nexcode/git';
export const GitService = Symbol('GitService');

export interface GitStatusEntry {
    status: string;
    path: string;
}

export interface GitResult {
    branch: string;
    branches: string[];
    status: GitStatusEntry[];
    conflicts: GitStatusEntry[];
    diff: string;
    stagedDiff: string;
    log: string[];
}

export interface GitService {
    inspect(workspacePath: string): Promise<GitResult>;
    createBranch(workspacePath: string, branchName: string, allowCreate: boolean): Promise<string>;
    switchBranch(workspacePath: string, branchName: string, allowSwitch: boolean): Promise<string>;
    deleteBranch(workspacePath: string, branchName: string, allowDelete: boolean): Promise<string>;
    resolveMergeConflict(workspacePath: string, filePath: string, side: 'ours' | 'theirs', allowResolve: boolean): Promise<string>;
    diffFile(workspacePath: string, filePath: string, staged: boolean): Promise<string>;
    stageFile(workspacePath: string, filePath: string, allowStage: boolean): Promise<string>;
    unstageFile(workspacePath: string, filePath: string, allowUnstage: boolean): Promise<string>;
    commit(workspacePath: string, message: string, allowCommit: boolean): Promise<string>;
}
