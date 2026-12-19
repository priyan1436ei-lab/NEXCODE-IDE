export const checkpointServicePath = '/services/nexcode/checkpoints';
export const CheckpointService = Symbol('CheckpointService');

export interface WorkspaceCheckpoint {
    id: string;
    path: string;
    createdAt: string;
}

export interface CheckpointService {
    createCheckpoint(workspacePath: string, id: string): Promise<WorkspaceCheckpoint>;
    restoreCheckpoint(workspacePath: string, id: string): Promise<void>;
    listCheckpoints(workspacePath: string): Promise<WorkspaceCheckpoint[]>;
}
