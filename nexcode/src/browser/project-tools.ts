import { SourceIndex, sameOverlay, verifyRenameTargets } from '../common/source-index';
import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandRegistry, MessageService } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { editor, languages, Position, Uri, Range } from '@theia/monaco-editor-core';
import { LanguageAnalysis, LanguageRequest, LanguageResult, safeSourcePath } from '../common/language-analysis';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';

const ignored = new Set(['node_modules', 'build', 'dist', 'target', 'coverage', 'vendor', 'out']);
const selector = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'];
const edit = (e: NonNullable<LanguageResult['edits']>[number]) =>
    ({ text: e.text, range: new Range(e.line, e.column, e.endLine, e.endColumn) });
interface Index { index: SourceIndex; disk: Map<string, string>; config?: string; }

@injectable()
export class ProjectTools {
    private cache = new Map<string, Promise<Index>>();
    private revision = 0;
    constructor(@inject(WorkspaceService) private workspace: WorkspaceService,
        @inject(FileService) private files: FileService,
        @inject(EditorManager) private editors: EditorManager,
        @inject(WorkspaceSession) session: WorkspaceSession,
        @inject(MessageService) private messages: MessageService,
        @inject(PermissionService) private permissions: PermissionService,
        @inject(LanguageAnalysis) private compiler: LanguageAnalysis) {
        const clear = () => { this.cache.clear(); this.revision++; };
        session.onDidSwitch(clear);
        session.onDidChangeFiles(clear);
        this.permissions.onDidChange(clear);
    }
    private async scan(root: URI, guard: () => void): Promise<Index> {
        const queue = [root];
        const disk = new Map<string, string>();
        let config: string | undefined;
        let entries = 0;
        const index = new SourceIndex();
        while (queue.length) {
            guard();
            const parent = await this.files.resolve(queue.pop()!);
            if (parent.isSymbolicLink) continue;

            for (const child of parent.children ?? []) {
                if (++entries > 250000) throw new Error('More than 250,000 directory entries. Open a smaller folder.');
                if (child.isSymbolicLink || child.name.startsWith('.')) continue;
                if (child.isDirectory) {
                    if (!ignored.has(child.name)) queue.push(child.resource);
                    continue;
                }
                const path = root.relative(child.resource)?.toString();
                if (!path || !child.isFile) continue;
                if ((path === 'tsconfig.json' || (path === 'jsconfig.json' && !config)) && (child.size ?? 0) <= 262144) {
                    guard();
                    config = (await this.files.read(child.resource, { limits: { size: 262144 } })).value;
                } else if (safeSourcePath(path)) {
                    index.add(path, child.size ?? 0);
                }
            }
        }
        if (!index.large) {
            const sources = [...index.paths.keys()];
            for (let i = 0; i < sources.length; i += 12) {
                guard();
                const paths = sources.slice(i, i + 12);
                const values = await Promise.all(paths.map(path => this.files.read(root.resolve(path), { limits: { size: 12582912 } })));
                paths.forEach((path, j) => disk.set(path, values[j].value));
            }
        }
        return { index, disk, config };
    }
    async run(root: URI, request: Omit<LanguageRequest, 'files'>, once = false) {
        const revision = this.revision;
        const guard = () => {
            const read = this.permissions.get('workspace-read');
            if (revision !== this.revision || read === 'deny' || (!once && read !== 'allow') || root.scheme !== 'file' ||
                !this.workspace.tryGetRoots().some(folder => !folder.isSymbolicLink && folder.resource.isEqual(root)))
                throw new Error('Workspace or permission changed.');
        };
        guard();
        const key = root.toString();
        let pending = this.cache.get(key);
        if (!pending) {
            pending = this.scan(root, guard);
            if (!once) this.cache.set(key, pending);
        }
        const { index, disk, config } = await pending.catch(e => {
            if (this.cache.get(key) === pending) this.cache.delete(key);
            throw e;
        });
        guard();
        const overlay = () => {
            const open = new Map<string,string>();
            for (const view of this.editors.all) {
                if (view.isDisposed) continue;
                const path = root.relative(view.editor.uri)?.toString();
                if (!path || !safeSourcePath(path) || !this.workspace.getWorkspaceRootUri(view.editor.uri)?.isEqual(root)) continue;
                const text = (view.editor.document as { getText?: () => string }).getText?.();
                if (text === undefined) throw new Error('Editor text unavailable.');
                open.set(path, text);
            }
            return open;
        };
        const before = overlay();
        let all = new Map(disk);
        for (const [path, text] of before) all.set(path, text);
        if (index.large) {
            if (request.action === 'rename' || request.action === 'references')
                throw new Error('Project-wide references and rename require a complete snapshot. Open a smaller workspace.');
            all = await index.snapshot(request.entry, all, async path => {
                guard();
                return (await this.files.read(root.resolve(path), { limits: { size: 12582912 } })).value;
            });
            guard();
        }
        const files = Array.from(all, ([path, text]) => ({ path, text }));
        const result = await this.compiler.analyze({ ...request, project: true, files, config });
        guard();
        if (request.action === 'rename' && result.edits?.length) {
            await verifyRenameTargets(result.edits.map(e => e.path), all, async path => {
                guard();
                if (before.has(path)) return before.get(path)!;
                const target = root.resolve(path);
                const stat = await this.files.resolve(target);
                guard();
                if (!stat.isFile || stat.isSymbolicLink) throw new Error('Rename target is no longer a regular file.');
                return (await this.files.read(target, { limits: { size: 12582912 } })).value;
            }).catch(error => {
                if (this.cache.get(key) === pending) this.cache.delete(key);
                throw error;
            });
            guard();
        }
        if (!sameOverlay(before, overlay())) throw new Error('Open sources changed during analysis. Retry.');
        if (index.large) result.truncated = true;
        return { result, all, resource: (path: string) => Uri.parse(root.resolve(path).toString()) };
    }
    register(commands: CommandRegistry, live: () => boolean): void {
        const query = async (model: editor.ITextModel, action: LanguageRequest['action'], pos?: Position, newName?: string) => {
            if (!live() || model.isDisposed() || this.permissions.get('workspace-read') !== 'allow') return;
            const uri = new URI(model.uri.toString());
            const root = this.workspace.getWorkspaceRootUri(uri);
            const entry = root?.relative(uri)?.toString();
            if (!root || !entry || !safeSourcePath(entry)) return;
            const version = model.getVersionId();
            const out = await this.run(root, { entry, action, offset: pos && model.getOffsetAt(pos), newName });
            if (live() && !model.isDisposed() && version === model.getVersionId() && out.all.get(entry) === model.getValue()) return out;
        };
        const allow = (question: string) => {
            const mode = this.permissions.get('workspace-edit');
            return mode === 'allow' || (mode === 'ask' && window.confirm(question));
        };
        languages.registerCompletionItemProvider(selector, {
            triggerCharacters: ['.'],
            async provideCompletionItems(model, position, _, token) {
                const answer = await query(model, 'completion', position);
                if (!answer || token.isCancellationRequested) return;
                const word = model.getWordUntilPosition(position);
                const range = new Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
                return { suggestions: answer.result.completions.map(label => ({ label, insertText: label, range, kind: languages.CompletionItemKind.Text })) };
            }
        });
        languages.registerHoverProvider(selector, {
            async provideHover(model, pos) {
                const value = (await query(model, 'hover', pos))?.result.hover;
                return value ? { contents: [{ value, isTrusted: false }] } : undefined;
            }
        });
        async function locations(model: editor.ITextModel, pos: Position, kind: 'definition' | 'references') {
            const answer = await query(model, kind, pos);
            if (!answer) return;
            return (kind === 'definition' ? answer.result.definitions : answer.result.references).map(p =>
                ({ uri: answer.resource(p.path), range: new Range(p.line, p.column, p.line, p.column) }));
        }
        languages.registerDefinitionProvider(selector, { provideDefinition: (m, p) => locations(m, p, 'definition') });
        languages.registerReferenceProvider(selector, { provideReferences: (m, p) => locations(m, p, 'references') });
        languages.registerDocumentFormattingEditProvider(selector, {
            async provideDocumentFormattingEdits(model) {
                const answer = await query(model, 'format');
                return answer && allow('Format the active document?') ? answer.result.edits?.map(edit) ?? [] : [];
            }
        });
        languages.registerRenameProvider(selector, {
            async provideRenameEdits(model, pos, name) {
                const answer = await query(model, 'rename', pos, name);
                if (!answer?.result.edits || !allow('Rename ' + answer.result.edits.length + ' occurrences?')) return;
                return { edits: answer.result.edits.map(e => {
                    const resource = answer.resource(e.path);
                    const open = editor.getModel(resource);
                    if (open && open.getValue() !== answer.all.get(e.path)) throw new Error('File changed. Retry rename.');
                    return { resource, textEdit: edit(e), versionId: open?.getVersionId() };
                }) };
            }
        });
        for (const action of ['fix', 'imports'] as const) {
            const label = action === 'fix' ? 'Add Missing Imports' : 'Organize Imports';
            commands.registerCommand({ id: 'nexcode.project.' + action, label: 'NEXCODE: ' + label }, {
                execute: async () => {
                    const current = this.editors.currentEditor?.editor.uri;
                    const model = current && editor.getModel(Uri.parse(current.toString()));
                    if (!model || !live()) return this.messages.info('Open a JS/TS editor and enable live checks first.');
                    const answer = await query(model, action);
                    if (!this.editors.currentEditor?.editor.uri.isEqual(current!)) return;
                    if (!answer?.result.edits?.length) return this.messages.info('No applicable import changes.');
                    if (answer.result.edits.some(e => answer.resource(e.path).toString() !== model.uri.toString())) throw new Error('Expected only current file edits.');
                    if (!allow(label + ' in the active file?')) return;
                    model.pushStackElement();
                    model.pushEditOperations([], answer.result.edits.map(edit), () => null);
                    model.pushStackElement();
                }
            });
        }
    }
}
