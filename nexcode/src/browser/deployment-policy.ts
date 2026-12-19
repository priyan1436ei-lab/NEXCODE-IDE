export type DeploymentAction = 'localhost' | 'docker';

export function getDeploymentCommand(action: DeploymentAction, imageName = 'nexcode-app'): string[] {
    if (action === 'localhost') {
        return ['npm', 'run', 'build'];
    }
    if (action !== 'docker') {
        throw new Error('Choose a supported deployment action.');
    }
    if (!isValidDockerImageName(imageName)) {
        throw new Error('Enter a valid Docker image name with optional lowercase repository path and tag.');
    }
    return ['docker', 'build', '-t', imageName, '.'];
}

function isValidDockerImageName(value: string): boolean {
    if (value.length === 0 || value.length > 255 || value !== value.toLowerCase()) {
        return false;
    }
    const [repository, tag, ...extra] = value.split(':');
    if (extra.length > 0 || (tag !== undefined && !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag))) {
        return false;
    }
    return repository.split('/').every(segment =>
        segment.length <= 255
        && /^[a-z0-9]+(?:(?:[._]|__|[-]+)[a-z0-9]+)*$/.test(segment)
    );
}
