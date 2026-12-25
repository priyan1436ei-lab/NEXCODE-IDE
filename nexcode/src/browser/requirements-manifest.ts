export interface Requirement {
    id: string;
    statement: string;
    acceptanceCriteria: string[];
    sourceFiles: string[];
    tests: string[];
}

export interface RequirementsManifest {
    schemaVersion: 1;
    project: string;
    requirements: Requirement[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function textList(value: unknown, label: string, allowEmpty = false): string[] {
    if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
        throw new Error(`${label} must be ${allowEmpty ? 'an array' : 'a non-empty array'} of strings.`);
    }

    return value.map((item, index) => requiredText(item, `${label}[${index}]`));
}

function workspacePath(value: string, label: string): string {
    const segments = value.split('/');
    if (value.startsWith('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)
        || segments.some(segment => segment === '' || segment === '.' || segment === '..' || /[:<>"|?*\x00-\x1f]/.test(segment) || /[. ]$/.test(segment) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment))) {
        throw new Error(`${label} must be a safe workspace-relative path using forward slashes.`);
    }
    return value;
}

function testSelector(value: string, label: string): string {
    const separator = value.lastIndexOf('#');
    if (separator <= 0 || separator === value.length - 1) {
        throw new Error(`${label} must use the format path/to/test#test-name.`);
    }
    const file = workspacePath(value.slice(0, separator), `${label} path`);
    const name = value.slice(separator + 1);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
        throw new Error(`${label} test-name must be a lowercase kebab-case selector.`);
    }
    return `${file}#${name}`;
}

export function parseRequirementsManifest(content: string): RequirementsManifest {
    let value: unknown;
    try {
        value = JSON.parse(content);
    } catch (error) {
        throw new Error(`Requirements manifest must contain valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!isRecord(value) || value.schemaVersion !== 1) {
        throw new Error('Requirements manifest must use schemaVersion 1.');
    }

    const project = requiredText(value.project, 'project');
    if (!Array.isArray(value.requirements)) {
        throw new Error('requirements must be an array.');
    }

    const identifiers = new Set<string>();
    const requirements = value.requirements.map((entry, index): Requirement => {
        if (!isRecord(entry)) {
            throw new Error(`requirements[${index}] must be an object.`);
        }

        const id = requiredText(entry.id, `requirements[${index}].id`);
        if (identifiers.has(id)) {
            throw new Error(`Requirement ID "${id}" is duplicated.`);
        }
        identifiers.add(id);

        return {
            id,
            statement: requiredText(entry.statement, `requirements[${index}].statement`),
            acceptanceCriteria: textList(entry.acceptanceCriteria, `requirements[${index}].acceptanceCriteria`),
            sourceFiles: textList(entry.sourceFiles ?? [], `requirements[${index}].sourceFiles`, true)
                .map((file, fileIndex) => workspacePath(file, `requirements[${index}].sourceFiles[${fileIndex}]`)),
            tests: textList(entry.tests, `requirements[${index}].tests`, true)
                .map((selector, testIndex) => testSelector(selector, `requirements[${index}].tests[${testIndex}]`))
        };
    });

    return { schemaVersion: 1, project, requirements };
}
