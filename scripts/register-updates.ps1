# Opt in only from a managed copy of these scripts outside the workspace.
[CmdletBinding(SupportsShouldProcess,ConfirmImpact='High')]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Publisher,
    [Parameter(Mandatory)][string]$InstalledExe,
    [Parameter(Mandatory)][string]$PreviousInstaller,
    [Parameter(Mandatory)][uri]$Feed
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or !$Feed.IsAbsoluteUri -or $Feed.Scheme -ne 'https' -or $Feed.UserInfo -or $Feed.Query -or
    $Feed.Fragment -or !$Feed.AbsolutePath.EndsWith('/')) { throw 'Windows and a managed HTTPS directory are required' }
$script = Join-Path $PSScriptRoot 'update-windows.ps1'
if (!$script.StartsWith(($env:ProgramFiles + '\'),[StringComparison]::OrdinalIgnoreCase)) { throw 'Deploy reviewed scripts under Program Files first' }
foreach ($file in @($InstalledExe,$PreviousInstaller)) {
    if ($file -notmatch '^[A-Za-z]:\\' -or $file -notmatch '\.exe$' -or $file -match '["%\r\n]') { throw 'Expected local executable paths' }
    $sign = Get-AuthenticodeSignature -LiteralPath $file
    if ($sign.Status -ne 'Valid' -or $sign.SignerCertificate.Thumbprint -ne $Publisher) { throw 'Publisher mismatch' }
}
if (!$PSCmdlet.ShouldProcess($Feed.AbsoluteUri,'Check daily at 10am and install signed updates when NEXCODE is closed')) { return }
$arguments = '-NoProfile -NonInteractive -File "{0}" -Publisher {1} -InstalledExe "{2}" -PreviousInstaller "{3}" -Feed "{4}" -Confirm:$false' -f $script,$Publisher,$InstalledExe,$PreviousInstaller,$Feed.AbsoluteUri
$action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'pwsh.exe') -Argument $arguments
$trigger = New-ScheduledTaskTrigger -Daily -At 10am
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'NEXCODE Verified Updates' -Action $action -Trigger $trigger -Principal $principal
