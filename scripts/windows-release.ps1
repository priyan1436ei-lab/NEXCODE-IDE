# Run from the repository root on the Windows release machine.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{40}$')][string]$Publisher)
$ErrorActionPreference = 'Stop'
$certificate = Get-Item "Cert:\CurrentUser\My\$Publisher"
if (!$certificate.HasPrivateKey -or $certificate.NotAfter -le (Get-Date)) { throw 'Valid signing key required' }
$env:NEXCODE_REQUIRE_SIGNED = '1'
$env:NEXCODE_SIGNER_THUMBPRINT = $Publisher
npm run build:electron:production
if ($LASTEXITCODE) { throw 'Build failed' }
& .\node_modules\.bin\electron-builder.cmd --win nsis --x64 --project electron-app "-c.win.signtoolOptions.certificateSha1=$Publisher" '-c.forceCodeSigning=true'
if ($LASTEXITCODE) { throw 'Signing failed' }
node scripts/write-release-manifest.mjs
if ($LASTEXITCODE) { throw 'Manifest failed' }
& .\scripts\verify-windows-installer.ps1
if ($LASTEXITCODE) { throw 'Installation verification failed' }
