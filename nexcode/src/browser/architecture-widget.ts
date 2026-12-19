import { inject, injectable } from '@theia/core/shared/inversify';
import { BaseWidget, open, OpenerService } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common/message-service';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { FileStat } from '@theia/filesystem/lib/common/files';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { parseRequirementsManifest, Requirement } from './requirements-manifest';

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
    relativeImportsFound: number;
    relativeImportsResolved: number;
    relativeImportsUnresolved: number;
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
export class ArchitectureWidget extends BaseWidget {
    static readonly ID = 'nexcode.architecture';
    private readonly content = document.createElement('div');
    private refreshRequest = 0;
    private refreshTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(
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

        this.toDispose.push(this.workspaceService.onWorkspaceChanged(() => void this.refresh()));
        this.toDispose.push(this.fileService.onDidFilesChange(() => {
            if (this.refreshTimer) {
                clearTimeout(this.refreshTimer);
            }
            this.refreshTimer = setTimeout(() => {
                this.refreshTimer = undefined;
                void this.refresh();
            }, 250);
        }));
        this.toDispose.push({
            dispose: () => {
                if (this.refreshTimer) {
                    clearTimeout(this.refreshTimer);
                }
            }
        });
        void this.refresh();
    }

    async refresh(): Promise<void> {
        const request = ++this.refreshRequest;
        this.showMessage('Loading architecture...');
        try {
            await this.workspaceService.ready;
            const roots = await this.workspaceService.roots;
            const projects: ArchitectureProject[] = [];

            for (const root of roots) {
                const manifestUri = root.resource.resolve('.nexcode/requirements.json');
                if (!await this.fileService.exists(manifestUri)) {
                    continue;
                }
                const manifestContent = (await this.fileService.read(manifestUri)).value;
                const manifest = parseRequirementsManifest(manifestContent);
                projects.push(await this.buildGraph(root, manifest.project, manifest.requirements));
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
        requirements: Requirement[]
    ): Promise<ArchitectureProject> {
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
            relativeImportsFound: 0,
            relativeImportsResolved: 0,
            relativeImportsUnresolved: 0,
            importLimitOmissions: 0,
            moduleLimitOmissions: 0,
            edgeLimitOmissions: 0
        };
        const omittedModules = new Set<string>();
        const omittedEdges = new Set<string>();
        for (const [filePath, owners] of fileEntries.slice(0, MAX_ANALYZED_FILES)) {
            const fileUri = root.resource.resolve(filePath);
            if (!await this.fileService.exists(fileUri)) {
                coverage.missingFiles++;
                continue;
            }
            const source = (await this.fileService.read(fileUri, {
                length: MAX_SOURCE_BYTES,
                acceptTextOnly: true
            })).value;
            coverage.analyzedFiles++;
            const imports = relativeImports(source);
            coverage.relativeImportsFound += imports.length;
            coverage.importLimitOmissions += Math.max(0, imports.length - MAX_IMPORTS_PER_FILE);
            for (const specifier of imports.slice(0, MAX_IMPORTS_PER_FILE)) {
                const importedPath = await this.resolveImport(root, filePath, specifier);
                if (!importedPath) {
                    coverage.relativeImportsUnresolved++;
                    continue;
                }
                coverage.relativeImportsResolved++;
                const importedId = `source:${importedPath}`;
                if (!nodeIds.has(importedId)) {
                    if (inferredModules >= MAX_INFERRED_MODULES) {
                        omittedModules.add(importedPath);
                        continue;
                    }
                    addNode({ id: importedId, label: importedPath, kind: 'source', filePath: importedPath });
                    inferredModules++;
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
        coverage.moduleLimitOmissions = omittedModules.size;
        coverage.edgeLimitOmissions = omittedEdges.size;
        return { root, nodes, edges, coverage };
    }

    private async resolveImport(root: FileStat, fromFile: string, specifier: string): Promise<string | undefined> {
        const resolved = resolveRelativeImport(fromFile, specifier);
        if (!resolved) {
            return undefined;
        }
        const hasExtension = /\.[a-z0-9]+$/i.test(resolved);
        const candidates = hasExtension
            ? [resolved]
            : [
                `${resolved}.ts`, `${resolved}.tsx`, `${resolved}.js`, `${resolved}.jsx`,
                `${resolved}.mjs`, `${resolved}.cjs`, `${resolved}.json`,
                `${resolved}/index.ts`, `${resolved}/index.tsx`, `${resolved}/index.js`, `${resolved}/index.jsx`
            ];
        for (const candidate of candidates) {
            if (await this.fileService.exists(root.resource.resolve(candidate))) {
                return candidate;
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
        note.textContent = `Requirements come from the manifest. Best-effort relative imports are inferred from up to ${MAX_ANALYZED_FILES} declared files, reading at most ${Math.round(MAX_SOURCE_BYTES / 1024)} KiB per file; unresolved and non-relative imports are omitted.`;
        this.content.append(heading, note);

        for (const project of projects) {
            const coverage = document.createElement('p');
            coverage.className = 'nexcode-architecture-note';
            coverage.textContent = `Coverage: analyzed ${project.coverage.analyzedFiles}/${project.coverage.declaredFiles} linked files; `
                + `${project.coverage.missingFiles} missing and ${project.coverage.fileLimitOmissions} beyond the file limit. `
                + `Resolved ${project.coverage.relativeImportsResolved}/${project.coverage.relativeImportsFound} relative imports; `
                + `${project.coverage.relativeImportsUnresolved} unresolved and ${project.coverage.importLimitOmissions} beyond the per-file import limit. `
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
            this.content.append(svg);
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

function relativeImports(content: string): string[] {
    const specifiers = new Set<string>();
    const patterns = [
        /\bimport\s+(?:[^'"]*?\s+from\s*)?['"]([^'"]+)['"]/g,
        /\bexport\s+[^'"]*?\s+from\s*['"]([^'"]+)['"]/g,
        /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g
    ];
    for (const pattern of patterns) {
        for (const match of content.matchAll(pattern)) {
            const specifier = match[1];
            if (specifier.startsWith('.')) {
                specifiers.add(specifier);
            }
        }
    }
    return [...specifiers];
}

function resolveRelativeImport(fromFile: string, specifier: string): string | undefined {
    if (specifier.includes('\\')) {
        return undefined;
    }
    const segments = fromFile.split('/');
    segments.pop();
    for (const segment of specifier.split('/')) {
        if (!segment || segment === '.') {
            continue;
        }
        if (segment === '..') {
            if (segments.length === 0) {
                return undefined;
            }
            segments.pop();
            continue;
        }
        if (segment.includes(':')) {
            return undefined;
        }
        segments.push(segment);
    }
    if (segments.length === 0 || segments.some(segment => ['.git', '.nexcode', 'node_modules'].includes(segment))) {
        return undefined;
    }
    return segments.join('/');
}
