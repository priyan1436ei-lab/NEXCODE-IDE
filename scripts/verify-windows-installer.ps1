$ErrorActionPreference = 'Stop'
$manifest = Get-Content dist/release-manifest.json -Raw | ConvertFrom-Json
if ($manifest.artifacts.Count -ne 1) { throw 'Expected one installer' }
$artifact = $manifest.artifacts[0]
$installer = (Resolve-Path (Join-Path dist $artifact.file)).Path
if ((Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant() -ne $artifact.sha256) {
    throw 'Installer SHA-256 disagrees with release manifest'
}
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [IO.Path]::GetTempPath() }
$destination = Join-Path $tempRoot ("nexcode-installed-" + [guid]::NewGuid().ToString('N'))
$report = [ordered]@{
    schemaVersion = 1; revision = $manifest.commit; installer = $artifact.file
    sha256 = $artifact.sha256; install = 'not-performed'; launch = 'not-performed'
    uninstall = 'not-performed'; signatureVerification = 'not-performed'; signerThumbprint = $null; qualification = 'blocked'
}
$exe = Join-Path $destination 'NEXCODE.exe'
$uninstaller = Join-Path $destination 'Uninstall NEXCODE.exe'
try {
    $signature = Get-AuthenticodeSignature -FilePath $installer
    $report.signatureVerification = [string]$signature.Status
    if ($signature.SignerCertificate) { $report.signerThumbprint = $signature.SignerCertificate.Thumbprint }
    # CI can qualify an unsigned alpha, but release signing must be explicitly
    # required and pinned to an independently configured publisher certificate.
    if ($env:NEXCODE_REQUIRE_SIGNED -eq '1') {
        if ($signature.Status -ne 'Valid' -or !$env:NEXCODE_SIGNER_THUMBPRINT -or
            $report.signerThumbprint -ne $env:NEXCODE_SIGNER_THUMBPRINT) {
            throw 'Release requires a valid Authenticode signature from the configured publisher'
        }
    } elseif ($signature.Status -ne 'Valid' -and $signature.Status -ne 'NotSigned') {
        throw "Installer has an invalid signature: $($signature.Status)"
    }
    if (Test-Path $destination) { throw 'Installation directory already exists' }
    $install = Start-Process -FilePath $installer -ArgumentList "/S /D=$destination" -Wait -PassThru
    if ($install.ExitCode -ne 0 -or !(Test-Path $exe -PathType Leaf)) { throw "Silent installation failed: $($install.ExitCode)" }
    if (!(Test-Path (Join-Path $destination "resources/server-plugins/nexcode-language-host/pyright/dist/pyright-langserver.js"))) { throw "Missing bundled Pyright server" }
    if ($env:NEXCODE_REQUIRE_SIGNED -eq '1') {
        $appSignature = Get-AuthenticodeSignature -LiteralPath $exe
        if ($appSignature.Status -ne 'Valid' -or $appSignature.SignerCertificate.Thumbprint -ne $env:NEXCODE_SIGNER_THUMBPRINT) {
            throw 'Installed application publisher mismatch'
        }
    }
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

$manifest.installedApplicationTest = 'passed'
$manifest.signatureVerification = $report.signatureVerification
$manifest.qualification = if ($env:NEXCODE_REQUIRE_SIGNED -eq '1') { 'signed-installed-passed' } else { 'installed-smoke-only' }
$manifest | ConvertTo-Json -Depth 8 | Set-Content dist/release-manifest.json -Encoding utf8
