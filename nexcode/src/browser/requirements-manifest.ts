export interface Requirement {
    id: string;
    statement: string;
    acceptanceCriteria: string[];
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
            tests: textList(entry.tests, `requirements[${index}].tests`, true)
        };
    });

    return { schemaVersion: 1, project, requirements };
}
