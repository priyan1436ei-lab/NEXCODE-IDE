function Assert-UpdateManifest($Manifest) {
    if ($Manifest.schemaVersion -ne 1 -or $Manifest.product -cne 'NEXCODE' -or
        $Manifest.platform -cne 'win32-x64' -or $Manifest.artifacts -isnot [array] -or
        $Manifest.artifacts.Count -ne 1 -or $Manifest.qualification -cne 'signed-installed-passed' -or
        $Manifest.signatureVerification -cne 'Valid' -or $Manifest.installedApplicationTest -cne 'passed' -or
        $Manifest.version -isnot [string] -or $Manifest.version -cnotmatch '^\d+\.\d+\.\d+$') {
        throw 'Expected a qualified, stable Windows release'
    }
    $version = [version]$Manifest.version
    $item = $Manifest.artifacts[0]
    if ($item.file -isnot [string] -or $item.file -cne "NEXCODE-Setup-$version-x64.exe" -or
        $item.sha256 -isnot [string] -or $item.sha256 -cnotmatch '^[0-9a-f]{64}$' -or
        $item.bytes -isnot [long] -and $item.bytes -isnot [int] -or
        $item.bytes -lt 1 -or $item.bytes -gt 1GB) { throw 'Invalid release artifact' }
}
