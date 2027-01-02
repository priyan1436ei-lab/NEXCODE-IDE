import { StudioWidget } from './studio-widget';
import { PermissionService } from './permission-service';
import { WorkspaceSession } from './workspace-session';
import { inject, injectable } from '@theia/core/shared/inversify';
import { open, OpenerService } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common/message-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileStat } from '@theia/filesystem/lib/common/files';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { parseRequirementsManifest, Requirement } from './requirements-manifest';
import {
    loadProjectPathConfig,
    pathAliasImports,
    ProjectPathConfig,
    relativeImports,
    resolvePathAlias,
    resolveRelativeImport
} from './import-analysis';

interface ArchitectureNode {
    id: string;
    label: string;
    kind: 'project' | 'requirement' | 'source' | 'test';
    filePath?: string;
}

interface ArchitectureEdge {
    from: string;
    to: string;
    kind: 'requirement' | 'import';
}

interface ArchitectureCoverage {
    declaredFiles: number;
    analyzedFiles: number;
    missingFiles: number;
    fileLimitOmissions: number;
    localImportsFound: number;
    localImportsResolved: number;
    localImportsUnresolved: number;
    importLimitOmissions: number;
    moduleLimitOmissions: number;
    edgeLimitOmissions: number;
}

interface ArchitectureProject {
    root: FileStat;
    nodes: ArchitectureNode[];
    edges: ArchitectureEdge[];
    coverage: ArchitectureCoverage;
}

const MAX_ANALYZED_FILES = 100;
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_IMPORTS_PER_FILE = 50;
const MAX_INFERRED_MODULES = 128;
const MAX_INFERRED_EDGES = 500;

@injectable()
export class ArchitectureWidget extends StudioWidget {
    static readonly ID = 'nexcode.architecture';
    private readonly content = document.createElement('div');
    private refreshRequest = 0;

    constructor(
        @inject(PermissionService) private readonly permissions: PermissionService,
        @inject(WorkspaceSession) private readonly session: WorkspaceSession,
        @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
        @inject(FileService) private readonly fileService: FileService,
        @inject(OpenerService) private readonly openerService: OpenerService,
        @inject(MessageService) private readonly messageService: MessageService
    ) {
        super();
        this.id = ArchitectureWidget.ID;
        this.title.label = 'Architecture';
        this.title.caption = 'Live requirement and file topology';
        this.title.iconClass = 'codicon codicon-type-hierarchy';
        this.addClass('nexcode-architecture-widget');
        this.node.append(this.content);

        this.toDispose.push(this.session.onDidSwitch(() => {
            this.content.replaceChildren();
            void this.refresh();
        }));
        this.toDispose.push(this.permissions.onDidChange(() => void this.refresh()));
        this.toDispose.push(this.session.onDidChangeFiles(() => void this.refresh()));
        this.toDispose.push({ dispose: () => { this.refreshRequest++; } });
        void this.refresh();
    }

    async refresh(): Promise<void> {
        const request = ++this.refreshRequest;
        if (this.permissions.get('workspace-read') === 'deny') {
            this.showMessage('Workspace reads are denied by the Permission Dashboard.', true);
            return;
        }
        const ensureCurrent = (): void => {
            if (this.isDisposed || request !== this.refreshRequest) throw new Error('Architecture refresh superseded.');
        };
        this.showMessage('Loading architecture...');
        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            const projects: ArchitectureProject[] = [];

            for (const root of roots) {
                ensureCurrent();
                const manifestUri = root.resource.resolve('.nexcode/requirements.json');
                if (!await this.fileService.exists(manifestUri)) {
                    continue;
                }
                ensureCurrent();
                const manifestContent = (await this.fileService.read(manifestUri)).value;
                ensureCurrent();
                const manifest = parseRequirementsManifest(manifestContent);
                projects.push(await this.buildGraph(root, manifest.project, manifest.requirements, ensureCurrent));
            }

            if (request !== this.refreshRequest) {
                return;
            }
            if (projects.length === 0) {
                this.showMessage('No requirements manifest found. Add .nexcode/requirements.json to view topology.');
                return;
            }
            this.renderProjects(projects);
        } catch (error) {
            if (request === this.refreshRequest) {
                this.showMessage(`Could not load architecture: ${error instanceof Error ? error.message : String(error)}`, true);
            }
        }

    }

    private async buildGraph(
        root: FileStat,
        projectName: string,
        requirements: Requirement[],
        ensureCurrent: () => void
    ): Promise<ArchitectureProject> {
        const pathConfig = await this.readProjectPathConfig(root, ensureCurrent);
        const nodes: ArchitectureNode[] = [{ id: 'project', label: projectName, kind: 'project' }];
        const edges: ArchitectureEdge[] = [];
        const nodeIds = new Set(nodes.map(node => node.id));
        const edgeIds = new Set<string>();
        const fileOwners = new Map<string, Set<string>>();
        const addNode = (node: ArchitectureNode): void => {
            if (!nodeIds.has(node.id)) {
                nodeIds.add(node.id);
                nodes.push(node);
            }
        };
        const addEdge = (edge: ArchitectureEdge): void => {
            const id = `${edge.kind}:${edge.from}->${edge.to}`;
            if (!edgeIds.has(id)) {
                edgeIds.add(id);
                edges.push(edge);
            }
        };
        const addFileOwner = (filePath: string, nodeId: string): void => {
            const owners = fileOwners.get(filePath) ?? new Set<string>();
            owners.add(nodeId);
            fileOwners.set(filePath, owners);
        };

        for (const requirement of requirements) {
            const requirementId = `requirement:${requirement.id}`;
            addNode({ id: requirementId, label: `${requirement.id}\n${requirement.statement}`, kind: 'requirement' });
            addEdge({ from: 'project', to: requirementId, kind: 'requirement' });
            for (const filePath of requirement.sourceFiles) {
                const sourceId = `source:${filePath}`;
                addNode({ id: sourceId, label: filePath, kind: 'source', filePath });
                addFileOwner(filePath, sourceId);
                addEdge({ from: requirementId, to: sourceId, kind: 'requirement' });
            }
            for (const selector of requirement.tests) {
                const filePath = selector.slice(0, selector.lastIndexOf('#'));
                const testId = `test:${selector}`;
                addNode({ id: testId, label: selector, kind: 'test', filePath });
                addFileOwner(filePath, testId);
                addEdge({ from: requirementId, to: testId, kind: 'requirement' });
            }
        }

        let inferredModules = 0;
        let inferredEdges = 0;
        const fileEntries = [...fileOwners.entries()];
        const coverage: ArchitectureCoverage = {
            declaredFiles: fileEntries.length,
            analyzedFiles: 0,
            missingFiles: 0,
            fileLimitOmissions: Math.max(0, fileEntries.length - MAX_ANALYZED_FILES),
            localImportsFound: 0,
            localImportsResolved: 0,
            localImportsUnresolved: 0,
            importLimitOmissions: 0,
            moduleLimitOmissions: 0,
            edgeLimitOmissions: 0
        };
        const omittedModules = new Set<string>();
        const omittedEdges = new Set<string>();
        const queued = new Set(fileEntries.map(([path]) => path));
        for (let index = 0; index < fileEntries.length && index < MAX_ANALYZED_FILES; index++) {
            ensureCurrent();
            const [filePath, owners] = fileEntries[index];
            const fileUri = root.resource.resolve(filePath);
            if (!await this.fileService.exists(fileUri)) {
                coverage.missingFiles++;
                continue;
            }
            ensureCurrent();
            const source = (await this.fileService.read(fileUri, {
                length: MAX_SOURCE_BYTES,
                acceptTextOnly: true
            })).value;
            coverage.analyzedFiles++;
            const imports = [...new Set([
                ...relativeImports(source, filePath),
                ...(pathConfig ? pathAliasImports(source, filePath, pathConfig) : [])
            ])];
            coverage.localImportsFound += imports.length;
            coverage.importLimitOmissions += Math.max(0, imports.length - MAX_IMPORTS_PER_FILE);
            for (const specifier of imports.slice(0, MAX_IMPORTS_PER_FILE)) {
                const importedPath = await this.resolveImport(root, filePath, specifier, pathConfig, ensureCurrent);
                if (!importedPath) {
                    coverage.localImportsUnresolved++;
                    continue;
                }
                coverage.localImportsResolved++;
                const importedId = `source:${importedPath}`;
                if (!nodeIds.has(importedId)) {
                    if (inferredModules >= MAX_INFERRED_MODULES) {
                        omittedModules.add(importedPath);
                        continue;
                    }
                    addNode({ id: importedId, label: importedPath, kind: 'source', filePath: importedPath });
                    inferredModules++;
                }
                if (!queued.has(importedPath)) {
                    queued.add(importedPath);
                    fileEntries.push([importedPath, new Set([importedId])]);
                }
                for (const ownerId of owners) {
                    if (ownerId === importedId) {
                        continue;
                    }
                    const edgeId = `import:${ownerId}->${importedId}`;
                    if (edgeIds.has(edgeId)) {
                        continue;
                    }
                    if (inferredEdges >= MAX_INFERRED_EDGES) {
                        omittedEdges.add(edgeId);
                        continue;
                    }
                    addEdge({ from: ownerId, to: importedId, kind: 'import' });
                    inferredEdges++;
                }
            }
        }
        coverage.fileLimitOmissions = Math.max(0, fileEntries.length - MAX_ANALYZED_FILES);
        coverage.moduleLimitOmissions = omittedModules.size;
        coverage.edgeLimitOmissions = omittedEdges.size;
        return { root, nodes, edges, coverage };
    }

    private async readProjectPathConfig(root: FileStat, ensureCurrent: () => void): Promise<ProjectPathConfig | undefined> {
        for (const name of ['tsconfig.json', 'jsconfig.json']) {
            ensureCurrent();
            const uri = root.resource.resolve(name);
            if (!await this.fileService.exists(uri)) {
                continue;
            }
            return loadProjectPathConfig(name, async configPath => {
                ensureCurrent();
                const configUri = root.resource.resolve(configPath);
                if (!await this.fileService.exists(configUri)) {
                    return undefined;
                }
                ensureCurrent();
                const content = (await this.fileService.read(configUri, {
                    length: MAX_SOURCE_BYTES,
                    acceptTextOnly: true
                })).value;
                ensureCurrent();
                return content;
            });
        }
        return undefined;
    }

    private async resolveImport(
        root: FileStat,
        fromFile: string,
        specifier: string,
        pathConfig: ProjectPathConfig | undefined,
        ensureCurrent: () => void
    ): Promise<string | undefined> {
        const relative = resolveRelativeImport(fromFile, specifier);
        const bases = relative ? [relative] : pathConfig ? resolvePathAlias(specifier, pathConfig) : [];
        if (bases.length === 0) {
            return undefined;
        }
        for (const base of bases) {
            const hasExtension = /\.[a-z0-9]+$/i.test(base);
            const candidates = hasExtension
                ? [base]
                : [
                    `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`,
                    `${base}.mjs`, `${base}.cjs`, `${base}.json`,
                    `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`, `${base}/index.jsx`
                ];
            for (const candidate of candidates) {
                ensureCurrent();
                if (await this.fileService.exists(root.resource.resolve(candidate))) {
                    return candidate;
                }
            }
        }
        return undefined;
    }

    private renderProjects(projects: ArchitectureProject[]): void {
        this.content.replaceChildren();
        const heading = document.createElement('h2');
        heading.className = 'nexcode-architecture-heading';
        heading.textContent = '2D Requirement, Evidence & Source Topology';
        const note = document.createElement('p');
        note.className = 'nexcode-architecture-note';
        note.textContent = `Requirements come from the manifest. TypeScript/JavaScript syntax is scanned for relative imports and root tsconfig/jsconfig paths aliases in up to ${MAX_ANALYZED_FILES} linked and transitively discovered files, reading at most ${Math.round(MAX_SOURCE_BYTES / 1024)} KiB per file. Local relative and workspace node_modules config extends are followed up to 16 files. Unresolved and external imports are omitted; require calls are heuristic, not proven runtime dependencies.`;
        this.content.append(heading, note);

        for (const project of projects) {
            const coverage = document.createElement('p');
            coverage.className = 'nexcode-architecture-note';
            coverage.textContent = `Coverage: analyzed ${project.coverage.analyzedFiles} files from ${project.coverage.declaredFiles} declared files; `
                + `${project.coverage.missingFiles} missing and ${project.coverage.fileLimitOmissions} beyond the file limit. `
                + `Resolved ${project.coverage.localImportsResolved}/${project.coverage.localImportsFound} local imports; `
                + `${project.coverage.localImportsUnresolved} unresolved and ${project.coverage.importLimitOmissions} beyond the per-file import limit. `
                + `Graph limits omitted ${project.coverage.moduleLimitOmissions} modules and ${project.coverage.edgeLimitOmissions} edges.`;
            this.content.append(coverage);
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            const referenceCount = project.nodes.filter(node => node.kind === 'source' || node.kind === 'test').length;
            const height = Math.max(620, 240 + referenceCount * 90);
            svg.setAttribute('viewBox', `0 0 1100 ${height}`);
            svg.setAttribute('role', 'img');
            svg.setAttribute('aria-label', `${project.nodes[0].label} architecture topology`);
            svg.classList.add('nexcode-architecture-graph');

            const positions = this.layoutNodes(project.nodes);
            for (const edge of project.edges) {
                const from = positions.get(edge.from);
                const to = positions.get(edge.to);
                if (!from || !to) {
                    continue;
                }
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', String(from.x + 150));
                line.setAttribute('y1', String(from.y + 38));
                line.setAttribute('x2', String(to.x));
                line.setAttribute('y2', String(to.y + 38));
                line.classList.add('nexcode-architecture-edge', `nexcode-architecture-edge-${edge.kind}`);
                svg.append(line);
            }

            for (const node of project.nodes) {
                const position = positions.get(node.id);
                if (!position) {
                    continue;
                }
                const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                group.classList.add('nexcode-architecture-node', `nexcode-architecture-node-${node.kind}`);
                group.setAttribute('transform', `translate(${position.x},${position.y})`);
                if (node.filePath) {
                    group.setAttribute('tabindex', '0');
                    group.setAttribute('role', 'button');
                    group.setAttribute('aria-label', `Open ${node.filePath}`);
                    const openFile = () => {
                        if (this.permissions.get('workspace-read') === 'deny') return;
                        void open(this.openerService, project.root.resource.resolve(node.filePath!)).catch(async error => {
                            await this.messageService.error(`Could not open ${node.filePath}: ${error instanceof Error ? error.message : String(error)}`);
                        });
                    };
                    group.addEventListener('click', openFile);
                    group.addEventListener('keydown', event => {
                        if (event instanceof KeyboardEvent && (event.key === 'Enter' || event.key === ' ')) {
                            event.preventDefault();
                            openFile();
                        }
                    });
                }

                const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                rect.setAttribute('width', '300');
                rect.setAttribute('height', '76');
                rect.setAttribute('rx', '8');
                rect.classList.add('nexcode-architecture-node-box');
                group.append(rect);

                const lines = node.label.split('\n');
                lines.forEach((lineText, index) => {
                    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                    text.setAttribute('x', '150');
                    text.setAttribute('y', String(index === 0 ? 32 : 51));
                    text.setAttribute('text-anchor', 'middle');
                    text.textContent = lineText.length > 38 ? `${lineText.slice(0, 35)}...` : lineText;
                    text.classList.add(index === 0 ? 'nexcode-architecture-node-title' : 'nexcode-architecture-node-detail');
                    group.append(text);
                });
                svg.append(group);
            }
            const focus = document.createElement('select');
            focus.setAttribute('aria-label', 'Trace affected modules');
            focus.add(new Option('All modules', ''));
            for (const node of project.nodes) if (node.filePath) focus.add(new Option(node.filePath, node.id));
            const summary = document.createElement('p');
            summary.setAttribute('role', 'status');
            focus.onchange = () => {
                const affected = new Set([focus.value]);
                for (const id of affected) for (const edge of project.edges) {
                    if (edge.to === id) affected.add(edge.from);
                }
                const paths = project.nodes.filter(n => n.filePath && n.id !== focus.value && affected.has(n.id));
                summary.textContent = !focus.value ? '' : paths.length ? 'Affected: ' + paths.map(n => n.filePath).join(', ') : 'No dependent files in this graph.';
            };
            const viewport = document.createElement('div');
            viewport.className = 'nx-graph-viewport';
            viewport.tabIndex = 0;
            viewport.setAttribute('role', 'region');
            viewport.setAttribute('aria-label', 'Scrollable architecture graph');
            viewport.append(svg);
            this.content.append(focus, summary, viewport);
        }
    }

    private layoutNodes(nodes: ArchitectureNode[]): Map<string, { x: number; y: number }> {
        const positions = new Map<string, { x: number; y: number }>();
        const project = nodes.find(node => node.kind === 'project');
        if (project) {
            positions.set(project.id, { x: 400, y: 20 });
        }
        const requirements = nodes.filter(node => node.kind === 'requirement');
        requirements.forEach((node, index) => {
            positions.set(node.id, { x: 400, y: 150 + index * 110 });
        });
        const references = nodes.filter(node => node.kind === 'source' || node.kind === 'test');
        references.forEach((node, index) => {
            positions.set(node.id, { x: 760, y: 150 + index * 90 });
        });
        return positions;
    }

    private showMessage(message: string, isError = false): void {
        this.content.replaceChildren();
        const status = document.createElement('p');
        status.className = isError
            ? 'nexcode-architecture-message nexcode-architecture-error'
            : 'nexcode-architecture-message';
        status.textContent = message;
        this.content.append(status);
    }
}
