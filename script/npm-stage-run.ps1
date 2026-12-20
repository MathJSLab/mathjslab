#Requires -Version 7.0
<# Loads the Windows-only credential in a child process, never through stdout. #>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $NodePath,
    [Parameter(Mandatory)]
    [ValidateSet('stage', 'complete', 'resume')]
    [string] $Command,
    [switch] $DryRun,
    [switch] $Retry,
    [string] $StorageDirectory = (Join-Path $env:LOCALAPPDATA 'MathJSLab\npm-stage'),
    [string] $UserConfig = (Join-Path $env:USERPROFILE '.npmrc-stage'),
    [string] $RunnerPath = (Join-Path $PSScriptRoot 'npm-release.mjs')
)

$ErrorActionPreference = 'Stop'
$sessionHelper = Join-Path $PSScriptRoot 'npm-stage-session.ps1'
$previousMarker = $env:MATHJSLAB_NPM_STAGE_SESSION
$entered = $false
$result = 1
try {
    & $sessionHelper -Action Enter -StorageDirectory $StorageDirectory -UserConfig $UserConfig
    $entered = $true
    $env:MATHJSLAB_NPM_STAGE_SESSION = '1'
    $nodeArguments = @($RunnerPath, $Command)
    if ($DryRun) { $nodeArguments += '--dry-run' }
    if ($Retry) { $nodeArguments += '--retry' }
    & $NodePath @nodeArguments
    $result = $LASTEXITCODE
} finally {
    if ($entered) { & $sessionHelper -Action Leave -StorageDirectory $StorageDirectory -UserConfig $UserConfig }
    [Environment]::SetEnvironmentVariable('MATHJSLAB_NPM_STAGE_SESSION', $previousMarker, 'Process')
}
exit $result
