import type * as TS from 'typescript';

export interface ProjectPathAlias {
    pattern: string;
    targets: string[];
}

export interface ProjectPathConfig {
    baseUrl: string;
    paths: ProjectPathAlias[];
}

interface ProjectPathConfigDocument {
    extends?: string[];
    baseUrl?: string;
    paths?: ProjectPathAlias[];
}

interface EffectiveProjectPathConfig {
    baseUrl?: string;
    paths?: ProjectPathAlias[];
    pathsDirectory?: string;
}

function moduleSpecifiers(content: string, fileName: string): string[] {
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(fileName)) {
        return [];
    }
    const ts: typeof TS = require('typescript');
    const source = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);
    const specifiers = new Set<string>();
    const add = (node: TS.Node | undefined): void => {
        if (node && ts.isStringLiteralLike(node)) {
            specifiers.add(node.text);
        }
    };
    const visit = (node: TS.Node): void => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            add(node.moduleSpecifier);
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
            add(node.moduleReference.expression);
        } else if (ts.isCallExpression(node) && node.arguments.length === 1
            && (node.expression.kind === ts.SyntaxKind.ImportKeyword
                || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
            add(node.arguments[0]);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return [...specifiers];
}

/** Extract syntactic module references without evaluating workspace code.
 * Calls to require() are heuristic: a local name can shadow the runtime loader.
 */
export function relativeImports(content: string, fileName: string): string[] {
    return moduleSpecifiers(content, fileName).filter(specifier => /^\.\.?\//.test(specifier));
}

function parseProjectPathConfigDocument(content: string): ProjectPathConfigDocument {
    const ts: typeof TS = require('typescript');
    const result = ts.parseConfigFileTextToJson('project-config.json', content);
    if (result.error) {
        throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, '\n'));
    }
    const config: unknown = result.config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new Error('Project configuration must be a JSON object.');
    }
    const rawExtends = 'extends' in config ? config.extends : undefined;
    let extendedPaths: string[] | undefined;
    if (typeof rawExtends === 'string') {
        extendedPaths = [rawExtends];
    } else if (rawExtends !== undefined) {
        if (!Array.isArray(rawExtends) || rawExtends.length > 16) {
            throw new Error('Project config extends must be local JSON paths with no more than 16 entries.');
        }
        extendedPaths = rawExtends.filter((value): value is string => typeof value === 'string');
        if (extendedPaths.length !== rawExtends.length) {
            throw new Error('Project config extends must contain only local JSON file paths.');
        }
    }
    const compilerOptions = 'compilerOptions' in config ? config.compilerOptions : undefined;
    if (compilerOptions === undefined) {
        return { extends: extendedPaths };
    }
    if (!compilerOptions || typeof compilerOptions !== 'object' || Array.isArray(compilerOptions)) {
        throw new Error('Project compilerOptions must be a JSON object.');
    }
    const rawBaseUrl = 'baseUrl' in compilerOptions ? compilerOptions.baseUrl : undefined;
    if (rawBaseUrl !== undefined && typeof rawBaseUrl !== 'string') {
        throw new Error('Project baseUrl must be a string.');
    }
    const rawPaths = 'paths' in compilerOptions ? compilerOptions.paths : undefined;
    if (rawPaths === undefined) {
        return { extends: extendedPaths, baseUrl: rawBaseUrl };
    }
    if (!rawPaths || typeof rawPaths !== 'object' || Array.isArray(rawPaths)) {
        throw new Error('Project paths must be an object of string arrays.');
    }
    const paths: ProjectPathAlias[] = [];
    for (const [pattern, targets] of Object.entries(rawPaths)) {
        if (pattern.split('*').length > 2 || !Array.isArray(targets)) {
            throw new Error('Project path mappings must use at most one wildcard and string-array targets.');
        }
        const stringTargets = targets.filter((target): target is string => typeof target === 'string');
        if (stringTargets.length !== targets.length || stringTargets.some(target => target.split('*').length > 2)) {
            throw new Error('Project path mappings must use at most one wildcard and string-array targets.');
        }
        paths.push({ pattern, targets: stringTargets });
    }
    return {
        extends: extendedPaths,
        baseUrl: rawBaseUrl,
        paths
    };
}

export function parseProjectPathConfig(content: string): ProjectPathConfig | undefined {
    const document = parseProjectPathConfigDocument(content);
    return document.paths ? { baseUrl: document.baseUrl ?? '', paths: document.paths } : undefined;
}

function normalizeWorkspacePath(base: string, value: string): string | undefined {
    if (value.includes('\\') || value.startsWith('/') || value.includes(':') || value.includes('\0')) {
        return undefined;
    }
    const parts = base ? base.split('/') : [];
    for (const segment of value.split('/')) {
        if (!segment || segment === '.') {
            continue;
        }
        if (segment === '..') {
            if (parts.length === 0) {
                return undefined;
            }
            parts.pop();
            continue;
        }
        if (/[. ]$/.test(segment) || ['.git', '.nexcode', 'node_modules'].includes(segment.toLowerCase())) {
            return undefined;
        }
        parts.push(segment);
    }
    return parts.join('/');
}

export async function loadProjectPathConfig(
    configPath: string,
    readConfig: (path: string) => Promise<string | undefined>
): Promise<ProjectPathConfig | undefined> {
    const contents = new Map<string, string | undefined>();
    const loaded = new Map<string, EffectiveProjectPathConfig | undefined>();
    const active = new Set<string>();
    let configReads = 0;
    const read = async (path: string): Promise<string | undefined> => {
        if (contents.has(path)) {
            return contents.get(path);
        }
        configReads += 1;
        if (configReads > 256) {
            throw new Error('Project config resolution exceeded 256 file checks.');
        }
        const content = await readConfig(path);
        contents.set(path, content);
        return content;
    };
    const visit = async (path: string): Promise<EffectiveProjectPathConfig | undefined> => {
        if (active.size + loaded.size >= 16 && !loaded.has(path)) {
            throw new Error('Project config extends chain exceeds 16 files.');
        }
        if (active.has(path)) {
            throw new Error('Project config extends chain contains a cycle.');
        }
        if (loaded.has(path)) {
            return loaded.get(path);
        }
        active.add(path);
        try {
            const content = await read(path);
            if (content === undefined) {
                throw new Error(`Project config extends file was not found: ${path}`);
            }
            const document = parseProjectPathConfigDocument(content);
            const inherited: EffectiveProjectPathConfig = {};
            for (const extendedPath of document.extends ?? []) {
                const parentPath = await resolveExtendedConfigPath(path, extendedPath, read);
                const parent = await visit(parentPath);
                if (!parent) {
                    continue;
                }
                if (parent.baseUrl !== undefined) {
                    inherited.baseUrl = parent.baseUrl;
                }
                if (parent.paths !== undefined) {
                    inherited.paths = parent.paths;
                    inherited.pathsDirectory = parent.pathsDirectory;
                }
            }
            const directory = path.slice(0, Math.max(0, path.lastIndexOf('/')));
            if (document.baseUrl !== undefined) {
                const baseUrl = normalizeWorkspacePath(directory, document.baseUrl);
                if (baseUrl === undefined) {
                    throw new Error(`Project baseUrl must stay inside the workspace: ${path}`);
                }
                inherited.baseUrl = baseUrl;
            }
            if (document.paths !== undefined) {
                inherited.paths = document.paths;
                inherited.pathsDirectory = directory;
            }
            const result = inherited.baseUrl !== undefined || inherited.paths !== undefined ? inherited : undefined;
            loaded.set(path, result);
            return result;
        } finally {
            active.delete(path);
        }
    };
    const effective = await visit(configPath);
    return effective?.paths !== undefined
        ? { baseUrl: effective.baseUrl ?? effective.pathsDirectory ?? '', paths: effective.paths }
        : undefined;
}

async function resolveExtendedConfigPath(
    configPath: string,
    extendedPath: string,
    readConfig: (path: string) => Promise<string | undefined>
): Promise<string> {
    const configDirectory = configPath.slice(0, Math.max(0, configPath.lastIndexOf('/')));
    const addJsonExtension = (path: string): string => /\.json$/i.test(path) ? path : `${path}.json`;
    if (/^\.\.?\//.test(extendedPath)) {
        const candidate = normalizeConfigPath(configDirectory, addJsonExtension(extendedPath));
        if (!candidate) {
            throw new Error('Project config extends must stay inside the workspace.');
        }
        if (await readConfig(candidate) !== undefined) {
            return candidate;
        }
        throw new Error(`Project config extends file was not found: ${extendedPath}`);
    }

    const packageSegments = extendedPath.split('/');
    const packageSegmentCount = packageSegments[0]?.startsWith('@') ? 2 : 1;
    if (extendedPath.includes('\\') || extendedPath.startsWith('/') || extendedPath.includes(':')
        || extendedPath.includes('\0') || packageSegments.some(segment =>
            !segment || segment === '.' || segment === '..' || /[. ]$/.test(segment)
            || ['.git', '.nexcode'].includes(segment.toLowerCase()))
        || packageSegments.length < packageSegmentCount
        || (packageSegmentCount === 2 && packageSegments[0].length < 2)) {
        throw new Error('Project config extends must reference a local file or package JSON config.');
    }
    const packagePath = packageSegments.slice(0, packageSegmentCount);
    const subpath = packageSegments.slice(packageSegmentCount);
    const directories = configDirectory ? configDirectory.split('/') : [];
    for (let depth = 0; depth <= Math.min(directories.length, 32); depth += 1) {
        const prefix = directories.slice(0, directories.length - depth);
        const packageRoot = normalizeConfigPath('', [...prefix, 'node_modules', ...packagePath].join('/'));
        if (!packageRoot) {
            continue;
        }
        if (subpath.length > 0) {
            const candidate = normalizeConfigPath(packageRoot, addJsonExtension(subpath.join('/')));
            if (candidate && await readConfig(candidate) !== undefined) {
                return candidate;
            }
            continue;
        }

        const packageManifestPath = `${packageRoot}/package.json`;
        const packageManifest = await readConfig(packageManifestPath);
        let packageConfigPath = 'tsconfig.json';
        if (packageManifest !== undefined) {
            let manifest: unknown;
            try {
                manifest = JSON.parse(packageManifest);
            } catch {
                throw new Error(`Package config manifest is invalid JSON: ${packageManifestPath}`);
            }
            if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
                throw new Error(`Package config manifest must be a JSON object: ${packageManifestPath}`);
            }
            const configuredPath = 'tsconfig' in manifest ? manifest.tsconfig : undefined;
            if (configuredPath !== undefined
                && (typeof configuredPath !== 'string' || configuredPath.trim().length === 0)) {
                throw new Error(`Package tsconfig entry must be a string: ${packageManifestPath}`);
            }
            if (typeof configuredPath === 'string') {
                packageConfigPath = configuredPath;
            }
        }
        const candidate = normalizeConfigPath(packageRoot, addJsonExtension(packageConfigPath));
        if (!candidate) {
            throw new Error(`Package tsconfig entry must stay inside the workspace: ${packageManifestPath}`);
        }
        if (await readConfig(candidate) !== undefined) {
            return candidate;
        }
        if (packageManifest !== undefined) {
            throw new Error(`Package config file was not found: ${candidate}`);
        }
    }
    throw new Error(`Project package config extends was not found inside the workspace: ${extendedPath}`);
}

function normalizeConfigPath(base: string, value: string): string | undefined {
    if (value.includes('\\') || value.startsWith('/') || value.includes(':') || value.includes('\0')) {
        return undefined;
    }
    const parts = base ? base.split('/') : [];
    for (const segment of value.split('/')) {
        if (!segment || segment === '.') {
            continue;
        }
        if (segment === '..') {
            if (parts.length === 0) {
                return undefined;
            }
            parts.pop();
            continue;
        }
        if (/[. ]$/.test(segment) || ['.git', '.nexcode'].includes(segment.toLowerCase())) {
            return undefined;
        }
        parts.push(segment);
    }
    return parts.join('/');
}

function matchPathAlias(specifier: string, mapping: ProjectPathAlias): { capture: string; specificity: number } | undefined {
    const wildcard = mapping.pattern.indexOf('*');
    if (wildcard < 0) {
        return specifier === mapping.pattern ? { capture: '', specificity: Number.POSITIVE_INFINITY } : undefined;
    }
    const prefix = mapping.pattern.slice(0, wildcard);
    const suffix = mapping.pattern.slice(wildcard + 1);
    if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)
        || specifier.length < prefix.length + suffix.length) {
        return undefined;
    }
    return {
        capture: suffix ? specifier.slice(prefix.length, -suffix.length) : specifier.slice(prefix.length),
        specificity: prefix.length
    };
}

function matchingPathAlias(specifier: string, config: ProjectPathConfig): { mapping: ProjectPathAlias; capture: string } | undefined {
    let best: { mapping: ProjectPathAlias; capture: string; specificity: number } | undefined;
    for (const mapping of config.paths) {
        const match = matchPathAlias(specifier, mapping);
        if (match && (!best || match.specificity > best.specificity)) {
            best = { mapping, capture: match.capture, specificity: match.specificity };
        }
    }
    return best;
}

export function pathAliasImports(content: string, fileName: string, config: ProjectPathConfig): string[] {
    return moduleSpecifiers(content, fileName).filter(specifier => matchingPathAlias(specifier, config) !== undefined);
}

export function resolvePathAlias(specifier: string, config: ProjectPathConfig): string[] {
    const match = matchingPathAlias(specifier, config);
    if (!match) {
        return [];
    }
    const baseUrl = normalizeWorkspacePath('', config.baseUrl);
    if (!baseUrl && config.baseUrl !== '' && config.baseUrl !== '.') {
        return [];
    }
    return match.mapping.targets.flatMap(target => {
        const expanded = target.replace('*', match.capture);
        const candidate = normalizeWorkspacePath(baseUrl ?? '', expanded);
        return candidate ? [candidate] : [];
    });
}

export function resolveRelativeImport(fromFile: string, specifier: string): string | undefined {
    if (specifier.includes('\\') || !/^\.\.?\//.test(specifier)) {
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
        if (segment.includes(':') || segment.includes('\0') || /[. ]$/.test(segment)) {
            return undefined;
        }
        segments.push(segment);
    }
    if (segments.length === 0 || segments.some(segment => ['.git', '.nexcode', 'node_modules'].includes(segment.toLowerCase()))) {
        return undefined;
    }
    return segments.join('/');
}
