$ErrorActionPreference = 'Stop'
$manifest = Get-Content dist/release-manifest.json -Raw | ConvertFrom-Json
if ($manifest.artifacts.Count -ne 1) { throw 'Expected one installer' }
$artifact = $manifest.artifacts[0]
$installer = (Resolve-Path (Join-Path dist $artifact.file)).Path
if ((Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant() -ne $artifact.sha256) {
    throw 'Installer SHA-256 disagrees with release manifest'
}
$destination = Join-Path $env:RUNNER_TEMP ("nexcode-installed-" + [guid]::NewGuid().ToString('N'))
$report = [ordered]@{
    schemaVersion = 1; revision = $manifest.commit; installer = $artifact.file
    sha256 = $artifact.sha256; install = 'not-performed'; launch = 'not-performed'
    uninstall = 'not-performed'; signatureVerification = 'not-performed'; qualification = 'blocked'
}
$exe = Join-Path $destination 'NEXCODE.exe'
$uninstaller = Join-Path $destination 'Uninstall NEXCODE.exe'
try {
    if (Test-Path $destination) { throw 'Installation directory already exists' }
    $install = Start-Process -FilePath $installer -ArgumentList "/S /D=$destination" -Wait -PassThru
    if ($install.ExitCode -ne 0 -or !(Test-Path $exe -PathType Leaf)) { throw "Silent installation failed: $($install.ExitCode)" }
    $report.install = 'passed'
    node scripts/installed-smoke.mjs $exe
    if ($LASTEXITCODE -ne 0) { throw 'Installed application smoke failed' }
    $report.launch = 'passed'
} finally {
    try {
        if (Test-Path $uninstaller -PathType Leaf) {
            $uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
            for ($attempt = 0; $attempt -lt 30 -and (Test-Path $exe); $attempt++) { Start-Sleep -Seconds 1 }
            if ($uninstall.ExitCode -ne 0 -or (Test-Path $exe)) { throw 'Silent uninstall failed' }
            $report.uninstall = 'passed'
        } elseif ($report.install -eq 'passed') { throw 'Installed uninstaller not found' }
        if ($report.install -eq 'passed' -and $report.launch -eq 'passed' -and $report.uninstall -eq 'passed') {
            $report.qualification = 'installed-smoke-passed'
        }
    } finally {
        New-Item -ItemType Directory -Path release-evidence -Force | Out-Null
        $report | ConvertTo-Json | Set-Content release-evidence/installed-smoke.json
    }
}
if ($report.qualification -ne 'installed-smoke-passed') { throw 'Installer qualification blocked' }
