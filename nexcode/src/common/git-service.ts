export const gitServicePath = '/services/nexcode/git';
export const GitService = Symbol('GitService');

export interface GitStatusEntry {
    status: string;
    path: string;
}

export interface GitTrackingStatus {
    name: string;
    ahead: number;
    behind: number;
}

export interface GitStashEntry {
    ref: string;
    oid: string;
    summary: string;
}

export interface GitResult {
    branch: string;
    branches: string[];
    remotes: string[];
    tracking: GitTrackingStatus | null;
    status: GitStatusEntry[];
    conflicts: GitStatusEntry[];
    diff: string;
    stagedDiff: string;
    log: string[];
    reflog: string[];
    stashes: GitStashEntry[];
    tags: string[];
}

export interface GitService {
    inspect(workspacePath: string): Promise<GitResult>;
    createBranch(workspacePath: string, branchName: string, allowCreate: boolean): Promise<string>;
    switchBranch(workspacePath: string, branchName: string, allowSwitch: boolean): Promise<string>;
    deleteBranch(workspacePath: string, branchName: string, allowDelete: boolean): Promise<string>;
    resolveMergeConflict(workspacePath: string, filePath: string, side: 'ours' | 'theirs', allowResolve: boolean): Promise<string>;
    fetch(workspacePath: string, allowFetch: boolean): Promise<string>;
    pull(workspacePath: string, allowPull: boolean): Promise<string>;
    push(workspacePath: string, allowPush: boolean): Promise<string>;
    publishBranch(workspacePath: string, remoteName: string, allowPublish: boolean): Promise<string>;
    stashChanges(workspacePath: string, allowStash: boolean): Promise<string>;
    applyStash(workspacePath: string, stashOid: string, allowApply: boolean): Promise<string>;
    createTag(workspacePath: string, tagName: string, message: string, allowCreate: boolean): Promise<string>;
    pushTag(workspacePath: string, tagName: string, remoteName: string, allowPush: boolean): Promise<string>;
    diffFile(workspacePath: string, filePath: string, staged: boolean): Promise<string>;
    stageFile(workspacePath: string, filePath: string, allowStage: boolean): Promise<string>;
    unstageFile(workspacePath: string, filePath: string, allowUnstage: boolean): Promise<string>;
    commit(workspacePath: string, message: string, allowCommit: boolean): Promise<string>;
}
