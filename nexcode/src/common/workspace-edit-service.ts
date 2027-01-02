export const workspaceEditServicePath = '/services/nexcode/workspace-edit';
export const WorkspaceEditService = Symbol('WorkspaceEditService');
export const AGENT_UNDO_TTL_MS = 10 * 60 * 1000;

export interface WorkspaceFileEdit {
    path: string;
    content: string;
}

export interface WorkspaceFilePreview {
    path: string;
    originalContent: string;
    proposedContent: string;
    originalSha256: string | null;
}

export interface WorkspaceEditService {
    sandboxProposal(workspacePath: string, preview: WorkspaceFilePreview, approved: boolean): Promise<void>;
    previewFiles(workspacePath: string, edits: WorkspaceFileEdit[]): Promise<WorkspaceFilePreview[]>;
    applyFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowApply: boolean): Promise<number>;
    undoFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowUndo: boolean): Promise<void>;
    previewFile(workspacePath: string, filePath: string, proposedContent: string): Promise<WorkspaceFilePreview>;
    applyFile(workspacePath: string, preview: WorkspaceFilePreview, allowApply: boolean): Promise<number>;
}
