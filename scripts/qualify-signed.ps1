# Run from a clean, trusted checkout on a managed Windows signing host.
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Use PowerShell 7 on Windows.' }
if ($env:NEXCODE_SIGNER_THUMBPRINT -notmatch '^[A-Fa-f0-9]{40}$') { throw 'Missing pinned signing certificate thumbprint.' }
if (!$env:WIN_CSC_LINK -or !$env:WIN_CSC_KEY_PASSWORD) { throw 'Configure the Windows signing certificate and password on a protected runner.' }
if (!(Test-Path -LiteralPath $env:WIN_CSC_LINK -PathType Leaf)) { throw 'Use a local certificate file on the signing host.' }
$previous = $env:NEXCODE_REQUIRE_SIGNED
try {
    $env:NEXCODE_REQUIRE_SIGNED = '1'
    npm run dist:win
    if ($LASTEXITCODE) { throw 'Packaging failed.' }
    $signature = Get-AuthenticodeSignature -FilePath 'dist/win-unpacked/NEXCODE.exe'
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $env:NEXCODE_SIGNER_THUMBPRINT) {
        throw 'Application signature is missing, invalid or from another publisher.'
    }
    & "$PSScriptRoot/verify-windows-installer.ps1"
} finally {
    $env:NEXCODE_REQUIRE_SIGNED = $previous
}
