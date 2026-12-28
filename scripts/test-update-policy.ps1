$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/update-policy.ps1"
foreach ($name in 'update-windows','register-updates','verify-windows-installer','windows-release') {
    $errors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile("$PSScriptRoot/$name.ps1",[ref]$null,[ref]$errors)
    if ($errors.Count) { throw $errors[0] }
}
$m = @{schemaVersion=1;product='NEXCODE';platform='win32-x64';version='1.2.3';qualification='signed-installed-passed';
    installedApplicationTest='passed';signatureVerification='Valid';artifacts=@(@{file='NEXCODE-Setup-1.2.3-x64.exe';bytes=123;sha256=('a'*64)})}
Assert-UpdateManifest $m
foreach ($edit in @({$m.qualification='installed-smoke-only'},{$m.version='1.2.3-alpha'},{$m.artifacts[0].bytes=-1},
    {$m.artifacts[0].file='../bad.exe'},{$m.signatureVerification='NotSigned'},{$m.artifacts[0].sha256='abc'})) {
    $saved = $m | ConvertTo-Json -Depth 6
    & $edit
    $rejected = $false
    try { Assert-UpdateManifest $m } catch { $rejected = $true }
    if (!$rejected) { throw "Accepted invalid update $edit" }
    $m = $saved | ConvertFrom-Json
}
