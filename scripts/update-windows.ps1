# Explicit opt-in updater for a managed feed. Only release versions with numeric components.
[CmdletBinding(SupportsShouldProcess=$true,ConfirmImpact='High')]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Publisher,
    [Parameter(Mandatory)][string]$InstalledExe,
    [Parameter(Mandatory)][string]$PreviousInstaller,
    [Parameter(Mandatory)][uri]$Feed
)
$ErrorActionPreference = 'Stop'
function Assert-Publisher([string]$File) {
    $sign = Get-AuthenticodeSignature -LiteralPath $File
    if ($sign.Status -ne 'Valid' -or $sign.SignerCertificate.Thumbprint -ne $Publisher) { throw 'Publisher mismatch' }
    $info = (Get-Item -LiteralPath $File).VersionInfo
    if ($info.ProductName -ne 'NEXCODE') { throw 'Unexpected product' }
    return [version]$info.ProductVersion
}
function Install-Verified([string]$File,[version]$Expected) {
    if ((Assert-Publisher $File) -ne $Expected) { throw 'Installer version mismatch' }
    $process = Start-Process -FilePath $File -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne 0 -or (Assert-Publisher $InstalledExe) -ne $Expected) { throw 'Installation check failed' }
}
if ($Feed.Scheme -ne 'https' -or $Feed.UserInfo -or $Feed.Query -or $Feed.Fragment -or !$Feed.AbsolutePath.EndsWith('/')) { throw 'Expected an HTTPS release directory' }
$current = Assert-Publisher $InstalledExe
if ((Assert-Publisher $PreviousInstaller) -ne $current) { throw 'A signed rollback installer for the current version is required' }
$manifest = Invoke-RestMethod -Uri ([uri]::new($Feed,'release-manifest.json')) -MaximumRedirection 0 -TimeoutSec 30
if ($manifest.product -ne 'NEXCODE' -or $manifest.platform -ne 'win32-x64' -or $manifest.artifacts.Count -ne 1) { throw 'Invalid release manifest' }
$version = [version]$manifest.version
if ($version -le $current) { Write-Output 'No newer release'; return }
$name = "NEXCODE-Setup-$version-x64.exe"
$item = $manifest.artifacts[0]
if ($item.file -ne $name -or $item.sha256 -notmatch '^[0-9a-f]{64}$') { throw 'Invalid release artifact' }
if (Get-Process NEXCODE -ErrorAction SilentlyContinue) { throw 'Close NEXCODE before updating' }
if (!$PSCmdlet.ShouldProcess($InstalledExe,"Install signed version $version and roll back on failure")) { return }
$directory = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
try {
    $file = Join-Path $directory.FullName $name
    Invoke-WebRequest -Uri ([uri]::new($Feed,$name)) -OutFile $file -MaximumRedirection 0 -TimeoutSec 300
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $item.sha256 -or (Assert-Publisher $file) -ne $version) { throw 'Update rejected' }
    try { Install-Verified $file $version }
    catch {
        Install-Verified $PreviousInstaller $current
        throw 'Update failed. Restored prior signed version.'
    }
} finally { Remove-Item -LiteralPath $directory.FullName -Recurse -Force -Confirm:$false }
