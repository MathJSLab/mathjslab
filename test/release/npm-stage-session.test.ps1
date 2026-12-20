#Requires -Version 7.0
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) {
    Write-Host 'SKIP: stage-session storage uses Windows DPAPI.'
    return
}

$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$helper = Join-Path $root 'script\npm-stage-session.ps1'
$directory = Join-Path $root ('test-results\stage-session-' + [guid]::NewGuid().ToString('N'))
$store = Join-Path $directory 'protected'
$config = Join-Path $directory '.npmrc-stage'
$original = Join-Path $directory '.npmrc'
$null = [IO.Directory]::CreateDirectory($directory)
$template = "registry=https://registry.npmjs.org/`n" + '//registry.npmjs.org/:_authToken=${NPM_TOKEN}'
[IO.File]::WriteAllText($config, $template)
[IO.File]::WriteAllText($original, 'original-credential-fixture-must-remain-unchanged')
$dummy = 'stage-fixture-' + [guid]::NewGuid().ToString('N')
$names = @('NPM_TOKEN', 'NPM_CONFIG_USERCONFIG', 'NODE_USE_SYSTEM_CA', 'MATHJSLAB_TEST_EXPECTED')
$before = @{}
foreach ($name in $names) { $before[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$existingSession = Get-Variable -Name MathJSLabNpmStageSession -Scope Global -ErrorAction SilentlyContinue
if ($null -ne $existingSession) { throw 'Run these tests in a fresh PowerShell process, not an active release session.' }
$passed = 0

function Assert-True([bool] $Condition, [string] $Message) {
    if (-not $Condition) { throw $Message }
}

function Assert-Fails([scriptblock] $Operation) {
    $failed = $false
    try { & $Operation } catch { $failed = $true }
    Assert-True $failed 'Expected the operation to stop.'
}

try {
    $env:NPM_TOKEN = $dummy
    $env:NPM_CONFIG_USERCONFIG = $config
    Assert-Fails { & $helper -Action Enter -StorageDirectory $store -UserConfig $config }
    Assert-True ($env:NPM_TOKEN -ceq $dummy) 'Missing storage modified the environment.'
    $passed++

    $env:NPM_CONFIG_USERCONFIG = $original
    Assert-Fails { & $helper -Action Save -FromEnvironment -StorageDirectory $store -UserConfig $config }
    Assert-True (-not (Test-Path -LiteralPath $store)) 'Refused capture still created storage.'
    $passed++

    $env:NPM_CONFIG_USERCONFIG = $config
    & $helper -Action Save -FromEnvironment -StorageDirectory $store -UserConfig $config
    $tokenFile = Join-Path $store 'token.clixml'
    Assert-True (Test-Path -LiteralPath $tokenFile -PathType Leaf) 'Protected file was not created.'
    Assert-True (-not [IO.File]::ReadAllText($tokenFile).Contains($dummy)) 'Fixture token appeared in plaintext.'
    $secret = Import-Clixml -LiteralPath $tokenFile
    try {
        Assert-True ($secret -is [Security.SecureString]) 'Storage is not a SecureString.'
        Assert-True ([Net.NetworkCredential]::new('', $secret).Password -ceq $dummy) 'DPAPI round trip failed.'
    } finally { if ($secret -is [Security.SecureString]) { $secret.Dispose() } }
    $passed++

    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    foreach ($entry in (Get-Acl -LiteralPath $store).Access) {
        Assert-True ($entry.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $sid) 'Directory ACL grants another identity access.'
    }
    Assert-True ((Get-Acl -LiteralPath $store).AreAccessRulesProtected) 'Directory still inherits permissions.'
    foreach ($entry in (Get-Acl -LiteralPath $tokenFile).Access) {
        Assert-True ($entry.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $sid) 'Token file ACL grants another identity access.'
    }
    $passed++

    $savedBytes = [IO.File]::ReadAllText($tokenFile)
    Assert-Fails { & $helper -Action Save -FromEnvironment -StorageDirectory $store -UserConfig $config }
    Assert-True ([IO.File]::ReadAllText($tokenFile) -ceq $savedBytes) 'Existing storage was overwritten without -Replace.'
    $passed++

    $env:NPM_TOKEN = 'previous-session-fixture'
    $env:NPM_CONFIG_USERCONFIG = $original
    Remove-Item Env:NODE_USE_SYSTEM_CA -ErrorAction SilentlyContinue
    & $helper -Action Enter -StorageDirectory $store -UserConfig $config
    Assert-True ($env:NPM_TOKEN -ceq $dummy) 'Session did not load saved token.'
    Assert-True ($env:NPM_CONFIG_USERCONFIG -eq $config) 'Session did not select stage config.'
    Assert-True ($env:NODE_USE_SYSTEM_CA -eq '1') 'Session did not enable the Windows CA store.'
    & $helper -Action Enter -StorageDirectory $store -UserConfig $config
    & $helper -Action Leave -StorageDirectory $store -UserConfig $config
    Assert-True ($env:NPM_TOKEN -ceq 'previous-session-fixture') 'Repeated Enter lost original session token.'
    Assert-True ($env:NPM_CONFIG_USERCONFIG -eq $original) 'Leave did not restore the original config selection.'
    Assert-True ([string]::IsNullOrEmpty($env:NODE_USE_SYSTEM_CA)) 'Leave did not restore the absent CA variable.'
    $passed++

    [IO.File]::WriteAllText($config, 'invalid config with a fixture literal credential')
    Assert-Fails { & $helper -Action Enter -StorageDirectory $store -UserConfig $config }
    Assert-True ($env:NPM_TOKEN -ceq 'previous-session-fixture') 'Invalid config changed the session token.'
    [IO.File]::WriteAllText($config, $template)
    $passed++

    $replacement = 'replacement-fixture-' + [guid]::NewGuid().ToString('N')
    $env:NPM_TOKEN = $replacement
    $env:NPM_CONFIG_USERCONFIG = $config
    & $helper -Action Save -FromEnvironment -Replace -StorageDirectory $store -UserConfig $config
    Remove-Item Env:NPM_TOKEN
    & $helper -Action Enter -StorageDirectory $store -UserConfig $config
    Assert-True ($env:NPM_TOKEN -ceq $replacement) 'Replacement token was not loaded.'
    & $helper -Action Leave -StorageDirectory $store -UserConfig $config
    Assert-True ([string]::IsNullOrEmpty($env:NPM_TOKEN)) 'Leave did not restore absent token.'
    $passed++

    $child = Join-Path $directory 'child.ps1'
    [IO.File]::WriteAllText($child, @'
param([string]$Helper, [string]$Store, [string]$Config)
$ErrorActionPreference = 'Stop'
& $Helper -Action Enter -StorageDirectory $Store -UserConfig $Config
if ($env:NPM_TOKEN -cne $env:MATHJSLAB_TEST_EXPECTED) { throw 'New-process credential load failed.' }
& $Helper -Action Leave -StorageDirectory $Store -UserConfig $Config
if (-not [string]::IsNullOrEmpty($env:NPM_TOKEN)) { throw 'New-process environment restoration failed.' }
Write-Host 'New-process load passed.'
'@)
    $env:MATHJSLAB_TEST_EXPECTED = $replacement
    & (Join-Path $PSHOME 'pwsh.exe') -NoProfile -File $child -Helper $helper -Store $store -Config $config
    Assert-True ($LASTEXITCODE -eq 0) 'Credential could not be loaded in a fresh PowerShell process.'
    $passed++

    $runner = Join-Path $directory 'runner.mjs'
    [IO.File]::WriteAllText($runner, @'
if (process.env.NPM_TOKEN !== process.env.MATHJSLAB_TEST_EXPECTED) throw Error('Adapter did not load the protected fixture.');
if (process.env.MATHJSLAB_NPM_STAGE_SESSION !== '1') throw Error('Adapter recursion marker is missing.');
if (process.argv[2] !== 'resume' || process.argv[3] !== '--dry-run') throw Error('Adapter arguments differ.');
console.log('Windows credential adapter passed without npm commands.');
'@)
    $bridge = Join-Path $root 'script\npm-stage-run.ps1'
    $node = (& node -p 'process.execPath' | Select-Object -Last 1).Trim()
    & (Join-Path $PSHOME 'pwsh.exe') -NoProfile -File $bridge -NodePath $node -Command resume -DryRun -StorageDirectory $store -UserConfig $config -RunnerPath $runner
    Assert-True ($LASTEXITCODE -eq 0) 'Windows credential adapter failed.'
    Assert-True ([string]::IsNullOrEmpty($env:NPM_TOKEN)) 'Child adapter leaked its credential into the parent process.'
    $passed++

    [IO.File]::WriteAllText($runner, 'process.exit(17);')
    & (Join-Path $PSHOME 'pwsh.exe') -NoProfile -File $bridge -NodePath $node -Command stage -StorageDirectory $store -UserConfig $config -RunnerPath $runner
    Assert-True ($LASTEXITCODE -eq 17) 'Windows credential adapter hid the child failure.'
    Assert-True ([string]::IsNullOrEmpty($env:NPM_TOKEN)) 'Failed child adapter leaked its credential into the parent process.'
    $passed++

    [IO.File]::WriteAllText($tokenFile, '<invalid>')
    Assert-Fails { & $helper -Action Enter -StorageDirectory $store -UserConfig $config }
    Assert-True ([string]::IsNullOrEmpty($env:NPM_TOKEN)) 'Corrupt storage changed the session token.'
    $passed++

    Assert-True ([IO.File]::ReadAllText($original) -ceq 'original-credential-fixture-must-remain-unchanged') 'Original npm config was modified.'
    Assert-Fails { & $helper -Action Enter -FromEnvironment -StorageDirectory $store -UserConfig $config }
    $passed++

    [pscustomobject]@{ Passed = $passed; RegistryCommands = 0; ActualTokensUsed = $false; Artifacts = $directory } | ConvertTo-Json -Compress
} finally {
    if ($null -ne (Get-Variable -Name MathJSLabNpmStageSession -Scope Global -ErrorAction SilentlyContinue)) {
        & $helper -Action Leave -StorageDirectory $store -UserConfig $config
    }
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $before[$name], 'Process') }
}
