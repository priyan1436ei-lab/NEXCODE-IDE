import { runSandbox } from './windows-sandbox';
import { SecurityAuditTrail } from './security-audit';
import { inject, injectable, optional } from '@theia/core/shared/inversify';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { AGENT_UNDO_TTL_MS, WorkspaceEditService, WorkspaceFileEdit, WorkspaceFilePreview } from '../common/workspace-edit-service';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES_PER_EDIT = 10;
const REVIEW_TTL_MS = AGENT_UNDO_TTL_MS;
const MAX_PENDING_REVIEWS = 100;

interface ResolvedEdit {
    preview: WorkspaceFilePreview;
    targetPath: string;
    parentPath: string;
    mode?: number;
}

interface UndoEdit extends ResolvedEdit {
    stagedPath?: string;
    removedPath?: string;
    changed: boolean;
}

@injectable()
export class WorkspaceEditServiceImpl implements WorkspaceEditService {
    private readonly reviews = new Map<string, number>();
    private readonly appliedReviews = new Map<string, { expiresAt: number; previews: WorkspaceFilePreview[] }>();
    private readonly activePaths = new Set<string>();
    constructor(@inject(SecurityAuditTrail) @optional() private readonly audit?: SecurityAuditTrail) {}

    private async reviewKey(workspacePath: string, previews: WorkspaceFilePreview[]): Promise<string> {
        const root = await realpath(resolve(workspacePath));
        return this.sha256(JSON.stringify([root, previews.map(p =>
            [p.path, p.originalSha256, p.originalContent, p.proposedContent])]));
    }

    private rememberReview(key: string): void {
        const now = Date.now();
        for (const [id, expiry] of this.reviews) {
            if (expiry <= now) this.reviews.delete(id);
        }
        while (this.reviews.size >= MAX_PENDING_REVIEWS) {
            this.reviews.delete(this.reviews.keys().next().value!);
        }
        this.reviews.set(key, now + REVIEW_TTL_MS);
    }
    async previewFile(workspacePath: string, filePath: string, proposedContent: string): Promise<WorkspaceFilePreview> {
        return (await this.previewFiles(workspacePath, [{ path: filePath, content: proposedContent }]))[0];
    }

    async applyFile(workspacePath: string, preview: WorkspaceFilePreview, allowApply: boolean): Promise<number> {
        return this.applyFiles(workspacePath, [preview], allowApply);
    }

    async previewFiles(workspacePath: string, edits: WorkspaceFileEdit[]): Promise<WorkspaceFilePreview[]> {
        if (!Array.isArray(edits)) {
            throw new Error('Agent edits must be provided as a file list.');
        }
        this.validateEditCount(edits.length);
        const seenPaths = new Set<string>();
        const previews: WorkspaceFilePreview[] = [];
        for (const edit of edits) {
            if (!edit || typeof edit !== 'object' || typeof edit.path !== 'string' || typeof edit.content !== 'string') {
                throw new Error('Each agent edit must contain string path and content fields.');
            }
            if (Buffer.byteLength(edit.content, 'utf8') > MAX_FILE_BYTES) {
                throw new Error(`Proposed file exceeds the 1 MiB edit limit: ${edit.path}`);
            }
            if (edit.content.includes('\0')) {
                throw new Error(`Agent edits support text files only: ${edit.path}`);
            }
            const { targetPath, root } = await this.resolveTarget(workspacePath, edit.path);
            this.assertUniquePath(seenPaths, targetPath);
            const original = await this.readExistingFile(targetPath);
            const workspaceRelativePath = relative(root, targetPath);
            if (!workspaceRelativePath || workspaceRelativePath.startsWith(`..${sep}`) || isAbsolute(workspaceRelativePath)) {
                throw new Error('File path escapes the workspace.');
            }
            previews.push({
                path: edit.path,
                originalContent: original?.content ?? '',
                proposedContent: edit.content,
                originalSha256: original?.sha256 ?? null
            });
        }
        this.rememberReview(await this.reviewKey(workspacePath, previews));
        return previews;
    }

    async sandboxProposal(workspacePath: string, preview: WorkspaceFilePreview, approved: boolean): Promise<void> {
        if (approved !== true) throw new Error('Sandbox approval required.');
        this.validatePreview(preview);
        const extension = /\.(js|cjs|mjs)$/i.exec(preview.path)?.[1];
        if (!extension) throw new Error('Review one standalone JavaScript proposal.');
        const key = await this.reviewKey(workspacePath, [preview]);
        if ((this.reviews.get(key) ?? 0) <= Date.now()) throw new Error('Generate a fresh matching preview.');
        await runSandbox(preview.proposedContent, extension.toLowerCase());
    }

    async applyFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowApply: boolean): Promise<number> {
        const id = this.audit?.operationId();
        if (id) await this.audit!.record(id, 'agent-edit', 'started');
        let undoKey: string | undefined;
        try {
            if (allowApply === true && Array.isArray(previews)) {
                undoKey = await this.reviewKey(workspacePath, previews);
            }
            await this.applyReviewedFiles(workspacePath, previews, allowApply);
        } catch (error) {
            if (id) await this.audit!.record(id, 'agent-edit', allowApply === true ? 'failed' : 'rejected')
                .catch(() => console.warn('Could not record agent-edit outcome.'));
            throw error;
        }
        const now = Date.now();
        for (const [key, record] of this.appliedReviews) {
            if (record.expiresAt <= now) this.appliedReviews.delete(key);
        }
        while (this.appliedReviews.size >= MAX_PENDING_REVIEWS) {
            this.appliedReviews.delete(this.appliedReviews.keys().next().value!);
        }
        const expiresAt = now + REVIEW_TTL_MS;
        this.appliedReviews.set(undoKey!, {
            expiresAt,
            previews: previews.map(preview => ({ ...preview }))
        });
        if (id) await this.audit!.record(id, 'agent-edit', 'succeeded')
            .catch(() => console.warn('Could not record agent-edit outcome.'));
        return expiresAt;
    }

    async undoFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowUndo: boolean): Promise<void> {
        const id = this.audit?.operationId();
        if (id) await this.audit!.record(id, 'agent-edit', 'started');
        try {
            await this.undoAppliedFiles(workspacePath, previews, allowUndo);
        } catch (error) {
            if (id) await this.audit!.record(id, 'agent-edit', allowUndo === true ? 'failed' : 'rejected')
                .catch(() => console.warn('Could not record agent-edit undo outcome.'));
            throw error;
        }
        if (id) await this.audit!.record(id, 'agent-edit', 'succeeded')
            .catch(() => console.warn('Could not record agent-edit undo outcome.'));
    }

    private async undoAppliedFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowUndo: boolean): Promise<void> {
        if (allowUndo !== true) throw new Error('Undoing Agent changes requires explicit approval.');
        if (!Array.isArray(previews)) throw new Error('Agent undo requires the exact applied file review.');
        this.validateEditCount(previews.length);
        previews.forEach(preview => this.validatePreview(preview));
        const undoKey = await this.reviewKey(workspacePath, previews);
        const record = this.appliedReviews.get(undoKey);
        if (!record || record.expiresAt <= Date.now()
            || JSON.stringify(record.previews) !== JSON.stringify(previews)) {
            throw new Error('No current applied Agent change exists for this workspace and exact review.');
        }

        const seenPaths = new Set<string>();
        const edits: UndoEdit[] = [];
        for (const preview of previews) {
            const { targetPath, parentPath } = await this.resolveTarget(workspacePath, preview.path);
            this.assertUniquePath(seenPaths, targetPath);
            const current = await this.readExistingFile(targetPath);
            if (!current || current.sha256 !== this.sha256(preview.proposedContent)) {
                this.appliedReviews.delete(undoKey);
                throw new Error(`File changed after the Agent edit. Undo was refused to preserve newer contents: ${preview.path}`);
            }
            edits.push({
                preview,
                targetPath,
                parentPath,
                mode: current.mode,
                changed: false
            });
        }
        const locks = edits.map(edit => process.platform === 'win32' ? edit.targetPath.toLowerCase() : edit.targetPath);
        if (locks.some(path => this.activePaths.has(path))) {
            throw new Error('Another approved operation owns a target file. Retry undo after it finishes.');
        }
        locks.forEach(path => this.activePaths.add(path));
        try {
            await this.restoreAppliedEdits(workspacePath, edits);
            this.appliedReviews.delete(undoKey);
        } finally {
            locks.forEach(path => this.activePaths.delete(path));
        }
    }

    private async restoreAppliedEdits(workspacePath: string, edits: UndoEdit[]): Promise<void> {
        const preserveRemovedPaths = new Set<string>();
        try {
            for (const edit of edits) {
                if (edit.preview.originalSha256 !== null) {
                    edit.stagedPath = join(edit.parentPath, `.nexcode-undo-${randomUUID()}.tmp`);
                    await writeFile(edit.stagedPath, edit.preview.originalContent, {
                        encoding: 'utf8',
                        flag: 'wx',
                        mode: edit.mode
                    });
                }
            }
            for (const edit of edits) {
                const { targetPath } = await this.resolveTarget(workspacePath, edit.preview.path);
                const current = await this.readExistingFile(targetPath);
                if (!current || current.sha256 !== this.sha256(edit.preview.proposedContent)) {
                    throw new Error(`File changed during Agent undo. No further changes were applied: ${edit.preview.path}`);
                }
                if (edit.preview.originalSha256 === null) {
                    edit.removedPath = join(edit.parentPath, `.nexcode-removed-${randomUUID()}.tmp`);
                    await rename(targetPath, edit.removedPath);
                } else {
                    await rename(edit.stagedPath!, targetPath);
                    edit.stagedPath = undefined;
                }
                edit.changed = true;
            }
        } catch (error) {
            const rollbackErrors: unknown[] = [];
            for (const edit of [...edits].reverse().filter(candidate => candidate.changed)) {
                try {
                    if (edit.preview.originalSha256 === null) {
                        if (edit.removedPath) await rename(edit.removedPath, edit.targetPath);
                        edit.removedPath = undefined;
                    } else {
                        const rollbackPath = join(edit.parentPath, `.nexcode-undo-rollback-${randomUUID()}.tmp`);
                        try {
                            await writeFile(rollbackPath, edit.preview.proposedContent, {
                                encoding: 'utf8',
                                flag: 'wx',
                                mode: edit.mode
                            });
                            await rename(rollbackPath, edit.targetPath);
                        } finally {
                            await rm(rollbackPath, { force: true });
                        }
                    }
                } catch (rollbackError) {
                    if (edit.removedPath) preserveRemovedPaths.add(edit.removedPath);
                    rollbackErrors.push(rollbackError);
                }
            }
            if (rollbackErrors.length) {
                const detail = rollbackErrors.map(item => item instanceof Error ? item.message : String(item)).join('; ');
                const recovery = preserveRemovedPaths.size
                    ? ` Preserved removed file data at: ${[...preserveRemovedPaths].join(', ')}.`
                    : '';
                throw new Error(`Undoing Agent changes failed: ${error instanceof Error ? error.message : String(error)}. Rollback was incomplete: ${detail}.${recovery}`);
            }
            throw error;
        } finally {
            await Promise.all(edits.flatMap(edit => [
                edit.stagedPath ? rm(edit.stagedPath, { force: true }) : Promise.resolve(),
                edit.removedPath && !preserveRemovedPaths.has(edit.removedPath)
                    ? rm(edit.removedPath, { force: true })
                    : Promise.resolve()
            ]));
        }
    }

    private async applyReviewedFiles(workspacePath: string, previews: WorkspaceFilePreview[], allowApply: boolean): Promise<void> {
        if (allowApply !== true) {
            throw new Error('Applying an agent file change requires explicit approval.');
        }
        if (!Array.isArray(previews)) {
            throw new Error('Reviewed agent changes must be provided as a file list.');
        }
        this.validateEditCount(previews.length);
        const seenPaths = new Set<string>();
        const edits: ResolvedEdit[] = [];
        for (const preview of previews) {
            this.validatePreview(preview);
            const { targetPath, parentPath } = await this.resolveTarget(workspacePath, preview.path);
            this.assertUniquePath(seenPaths, targetPath);
            const original = await this.readExistingFile(targetPath);
            if ((original?.sha256 ?? null) !== preview.originalSha256) {
                throw new Error(`File changed after review. Generate a fresh preview before applying: ${preview.path}`);
            }
            edits.push({ preview, targetPath, parentPath, mode: original?.mode });
        }

        const key = await this.reviewKey(workspacePath, previews);
        if ((this.reviews.get(key) ?? 0) <= Date.now()) {
            throw new Error('No current server-issued review exists for this workspace and exact change.');
        }
        const locks = edits.map(edit => process.platform === 'win32' ? edit.targetPath.toLowerCase() : edit.targetPath);
        if (locks.some(path => this.activePaths.has(path))) {
            throw new Error('Another approved operation owns a target file. Review again after it finishes.');
        }
        this.reviews.delete(key);
        locks.forEach(path => this.activePaths.add(path));
        try {
            await this.writeReviewedEdits(workspacePath, edits);
        } finally {
            locks.forEach(path => this.activePaths.delete(path));
        }
    }

    private async writeReviewedEdits(workspacePath: string, edits: ResolvedEdit[]): Promise<void> {
        const temporaryPaths: string[] = [];
        try {
            for (const edit of edits) {
                const temporaryPath = join(edit.parentPath, `.nexcode-edit-${randomUUID()}.tmp`);
                temporaryPaths.push(temporaryPath);
                await writeFile(temporaryPath, edit.preview.proposedContent, {
                    encoding: 'utf8',
                    flag: 'wx',
                    mode: edit.mode
                });
            }
        } catch (error) {
            await Promise.all(temporaryPaths.map(temporaryPath => rm(temporaryPath, { force: true })));
            throw error;
        }

        const applied: ResolvedEdit[] = [];
        try {
            for (let index = 0; index < edits.length; index += 1) {
                const edit = edits[index];
                const { targetPath } = await this.resolveTarget(workspacePath, edit.preview.path);
                const current = await this.readExistingFile(targetPath);
                if ((current?.sha256 ?? null) !== edit.preview.originalSha256) {
                    throw new Error(`File changed after review. Generate a fresh preview before applying: ${edit.preview.path}`);
                }
                await rename(temporaryPaths[index], targetPath);
                applied.push(edit);
            }
        } catch (error) {
            const rollbackErrors: unknown[] = [];
            for (const edit of applied.reverse()) {
                try {
                    const resolved = await this.resolveTarget(workspacePath, edit.preview.path);
                    const current = await this.readExistingFile(resolved.targetPath);
                    if (current?.sha256 !== this.sha256(edit.preview.proposedContent)) {
                        throw new Error('File changed after application; preserving newer contents: ' + edit.preview.path);
                    }
                    if (edit.preview.originalSha256 === null) {
                        await rm(edit.targetPath, { force: true });
                    } else {
                        const rollbackPath = join(edit.parentPath, `.nexcode-rollback-${randomUUID()}.tmp`);
                        try {
                            await writeFile(rollbackPath, edit.preview.originalContent, {
                                encoding: 'utf8',
                                flag: 'wx',
                                mode: edit.mode
                            });
                            await rename(rollbackPath, edit.targetPath);
                        } finally {
                            await rm(rollbackPath, { force: true });
                        }
                    }
                } catch (rollbackError) {
                    rollbackErrors.push(rollbackError);
                }
            }
            if (rollbackErrors.length > 0) {
                const rollbackSummary = rollbackErrors.map(rollbackError =>
                    rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
                ).join('; ');
                throw new Error(`Applying agent changes failed: ${error instanceof Error ? error.message : String(error)}. Rollback was incomplete: ${rollbackSummary}`);
            }
            throw error;
        } finally {
            await Promise.all(temporaryPaths.map(temporaryPath => rm(temporaryPath, { force: true })));
        }
    }

    private validateEditCount(editsLength: number): void {
        if (!Number.isInteger(editsLength) || editsLength < 1 || editsLength > MAX_FILES_PER_EDIT) {
            throw new Error(`An agent edit must contain between 1 and ${MAX_FILES_PER_EDIT} files.`);
        }
    }

    private validatePreview(preview: WorkspaceFilePreview): void {
        if (!preview || typeof preview !== 'object' || typeof preview.path !== 'string'
            || typeof preview.originalContent !== 'string' || typeof preview.proposedContent !== 'string'
            || (preview.originalSha256 !== null && typeof preview.originalSha256 !== 'string')) {
            throw new Error('The reviewed file snapshot is invalid.');
        }
        if (Buffer.byteLength(preview.proposedContent, 'utf8') > MAX_FILE_BYTES) {
            throw new Error(`Proposed file exceeds the 1 MiB edit limit: ${preview.path}`);
        }
        if (Buffer.byteLength(preview.originalContent, 'utf8') > MAX_FILE_BYTES
            || preview.proposedContent.includes('\0') || preview.originalContent.includes('\0')) {
            throw new Error(`Agent edits support bounded text files only: ${preview.path}`);
        }
        if (preview.originalSha256 === null
            ? preview.originalContent !== ''
            : !/^[a-f0-9]{64}$/i.test(preview.originalSha256)
                || this.sha256(preview.originalContent) !== preview.originalSha256) {
            throw new Error(`The reviewed file snapshot is invalid: ${preview.path}`);
        }
    }

    private assertUniquePath(seenPaths: Set<string>, targetPath: string): void {
        const normalizedPath = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
        if (seenPaths.has(normalizedPath)) {
            throw new Error(`An agent edit contains the same file more than once: ${targetPath}`);
        }
        seenPaths.add(normalizedPath);
    }

    private async resolveTarget(workspacePath: string, filePath: string): Promise<{ root: string; targetPath: string; parentPath: string }> {
        if (typeof workspacePath !== 'string' || !isAbsolute(workspacePath)) {
            throw new Error('Workspace path must be absolute.');
        }
        if (typeof filePath !== 'string' || !filePath || filePath.includes('\0') || filePath.includes('\\')
            || filePath.startsWith('/') || /^[A-Za-z]:/.test(filePath)) {
            throw new Error('File path must be workspace-relative and use forward slashes.');
        }
        const segments = filePath.split('/');
        if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.includes(':')
            || segment.endsWith('.') || segment.endsWith(' '))
            || segments.some(segment => /^(?:\.git|\.nexcode|node_modules|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.netrc|.*\.(?:pem|key|pfx|p12))$/i.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
            throw new Error('File path contains an invalid or protected workspace segment.');
        }

        const root = await realpath(resolve(workspacePath));
        let current = root;
        for (const segment of segments.slice(0, -1)) {
            current = join(current, segment);
            const info = await lstat(current);
            if (info.isSymbolicLink() || !info.isDirectory()) {
                throw new Error(`Refusing to edit through a non-directory or symbolic link: ${segment}`);
            }
        }
        const targetPath = join(current, segments[segments.length - 1]);
        const workspaceRelativePath = relative(root, targetPath);
        if (!workspaceRelativePath || workspaceRelativePath.startsWith(`..${sep}`) || isAbsolute(workspaceRelativePath)) {
            throw new Error('File path escapes the workspace.');
        }
        return { root, targetPath, parentPath: current };
    }

    private async readExistingFile(targetPath: string): Promise<{ content: string; sha256: string; mode: number } | undefined> {
        try {
            const info = await lstat(targetPath);
            if (info.isSymbolicLink() || !info.isFile()) {
                throw new Error('Agent edits can target regular files only; symbolic links and directories are blocked.');
            }
            if (info.size > MAX_FILE_BYTES) {
                throw new Error('Existing file exceeds the 1 MiB edit limit.');
            }
            const content = await readFile(targetPath, 'utf8');
            if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES || content.includes('\0')) {
                throw new Error('Agent edits support bounded text files only.');
            }
            return { content, sha256: this.sha256(content), mode: info.mode };
        } catch (error) {
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
                return undefined;
            }
            throw error;
        }
    }

    private sha256(content: string): string {
        return createHash('sha256').update(content).digest('hex');
    }
}
