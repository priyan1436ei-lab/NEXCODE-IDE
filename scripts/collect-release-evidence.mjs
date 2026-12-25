// Collect repeatable dependency evidence without modifying the dependency tree.
// Exit nonzero unless audits are available, no high/critical findings remain,
// and an SPDX inventory is available. Human license acceptance remains separate.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const reportDirectory = path.resolve(process.argv[2] ?? 'release-evidence');
await mkdir(reportDirectory, { recursive: true });
const lockBytes = await readFile('package-lock.json');
const lock = JSON.parse(lockBytes.toString('utf8'));

function runNpm(args) {
    // npm invoked through node avoids .cmd shell quoting problems on Windows.
    const npmCli = process.env.npm_execpath;
    const cmd = npmCli ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const commandArgs = npmCli ? [npmCli, ...args] : args;
    const result = spawnSync(cmd, commandArgs, {
        encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 180000,
        windowsHide: true, shell: !npmCli && process.platform === 'win32'
    });
    let data;
    try { data = JSON.parse(result.stdout ?? ''); } catch { /* unavailable */ }
    return { status: result.status, data, failure: result.error?.code ?? null };
}

const full = runNpm(['audit', '--json']);
const production = runNpm(['audit', '--omit=dev', '--json']);
const sbom = runNpm(['sbom', '--sbom-format', 'spdx']);
const git = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { encoding: 'utf8', windowsHide: true });
const revision = git.status === 0 ? git.stdout.trim() : null;
const lockedPackages = Object.entries(lock.packages ?? {})
    .filter(([key, value]) => key.includes('node_modules/') && !value.link);
const licenseInventory = lockedPackages.map(([location, value]) => ({
    location, version: value.version ?? null, declaredLicense: value.license ?? null,
    developmentOnly: Boolean(value.dev), optional: Boolean(value.optional)
})).sort((a,b) => a.location.localeCompare(b.location));
const auditCounts = audit => {
    const counts = audit.data?.metadata?.vulnerabilities;
    if (!counts || !['high', 'critical', 'total'].every(key => Number.isInteger(counts[key]) && counts[key] >= 0)
        || ![0, 1].includes(audit.status) || audit.failure) {
        return null;
    }
    return counts;
};
const fullCounts = auditCounts(full);
const productionCounts = auditCounts(production);
const hasSbom = sbom.status === 0 && typeof sbom.data?.spdxVersion === 'string' && Array.isArray(sbom.data?.packages);
const securityGate = Boolean(fullCounts && productionCounts && fullCounts.high === 0
    && fullCounts.critical === 0 && productionCounts.high === 0 && productionCounts.critical === 0);
const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(), revision,
    platform: process.platform, architecture: process.arch, nodeVersion: process.version,
    lockfileSha256: createHash('sha256').update(lockBytes).digest('hex'),
    fullAudit: fullCounts, productionAudit: productionCounts,
    spdxInventoryAvailable: hasSbom, declaredPackages: licenseInventory.length,
    packagesWithoutDeclaredLicense: licenseInventory.filter(item => !item.declaredLicense).length,
    dependencySecurityGate: securityGate ? 'passed' : 'blocked',
    licenseReview: 'manual-review-required',
    windowsRelease: 'not-qualified-by-this-report'
};
await writeFile(path.join(reportDirectory, 'qualification.json'), JSON.stringify(report, null, 2) + '\n');
await writeFile(path.join(reportDirectory, 'declared-licenses.json'), JSON.stringify(licenseInventory, null, 2) + '\n');
for (const [name, value] of [['audit-full.json', full.data], ['audit-production.json', production.data], ['dependency-sbom.spdx.json', hasSbom ? sbom.data : undefined]]) {
    if (value) {
        await writeFile(path.join(reportDirectory, name), JSON.stringify(value, null, 2) + '\n');
    } else {
        // Never leave a stale previous successful artifact at this path.
        const { rm } = await import('node:fs/promises');
        await rm(path.join(reportDirectory, name), { force: true });
    }
}
console.log(JSON.stringify(report, null, 2));
if (!securityGate || !hasSbom) {
    console.error('Dependency qualification blocked: inspect qualification.json before release.');
    process.exitCode = 1;
}
