import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeploymentCommand } from '../nexcode/lib/browser/deployment-policy.js';

test('allows only declared local and Docker deployment commands with validated image names', () => {
    assert.deepEqual(getDeploymentCommand('localhost'), ['npm', 'run', 'build']);
    assert.deepEqual(getDeploymentCommand('docker', 'nexcode-app'), ['docker', 'build', '-t', 'nexcode-app', '.']);
    assert.deepEqual(getDeploymentCommand('docker', 'ghcr.io/nexcode/app:v1.2'), ['docker', 'build', '-t', 'ghcr.io/nexcode/app:v1.2', '.']);
    for (const invalidName of ['../unsafe', 'Uppercase', 'nexcode app', 'name:bad:tag', '-bad', 'repo//image']) {
        assert.throws(() => getDeploymentCommand('docker', invalidName), /valid Docker image name/);
    }
    assert.throws(() => getDeploymentCommand('invalid-action'), /supported deployment action/);
});
