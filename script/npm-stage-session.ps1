#Requires -Version 7.0
<#
.SYNOPSIS
Protects a stage-only npm token with Windows DPAPI and loads it for a release session.
.DESCRIPTION
Run directly in PowerShell, not through npm run or another child process, when
entering/leaving a session. No account, registry or original .npmrc changes occur.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Save', 'Enter', 'Leave', 'Status')]
    [string] $Action,

    [switch] $FromEnvironment,
    [switch] $Replace,

    [string] $StorageDirectory = (Join-Path $env:LOCALAPPDATA 'MathJSLab\npm-stage'),
    [string] $UserConfig = (Join-Path $env:USERPROFILE '.npmrc-stage')
)

& {
    # Keep strict mode and local preferences inside this scope when dot-sourced.
    Set-StrictMode -Version Latest
    $ErrorActionPreference = 'Stop'

    if (-not $IsWindows) {
        throw 'This helper requires Windows. Export-Clixml does not encrypt credentials on Linux or macOS.'
    }
    if (($FromEnvironment -or $Replace) -and $Action -ne 'Save') {
        throw '-FromEnvironment and -Replace are only valid with -Action Save.'
    }

    $storePath = [IO.Path]::GetFullPath($StorageDirectory)
    $configPath = [IO.Path]::GetFullPath($UserConfig)
    $tokenPath = Join-Path $storePath 'token.clixml'
    $sessionVariable = Get-Variable -Name MathJSLabNpmStageSession -Scope Global -ErrorAction SilentlyContinue
    $session = if ($null -ne $sessionVariable) { $sessionVariable.Value } else { $null }
    $environmentNames = @('NPM_TOKEN', 'NPM_CONFIG_USERCONFIG', 'NODE_USE_SYSTEM_CA')

    function Assert-StageConfig {
        if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
            throw 'The separate .npmrc-stage configuration is missing. The original .npmrc will not be modified.'
        }
        $expected = "registry=https://registry.npmjs.org/`n" + '//registry.npmjs.org/:_authToken=${NPM_TOKEN}'
        $actual = [IO.File]::ReadAllText($configPath).Replace("`r`n", "`n").Trim()
        if ($actual -ne $expected) {
            throw 'The stage configuration must contain only the official registry and the literal ${NPM_TOKEN} reference. Contents withheld.'
        }
    }

    function Read-ProtectedToken {
        param([string] $Path = $tokenPath)
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
            throw 'No protected stage token was found. Run -Action Save first.'
        }
        try {
            $secret = Import-Clixml -LiteralPath $Path -ErrorAction Stop
        } catch {
            throw 'Cannot decrypt the saved token. Use the same Windows user and machine, or save the token again from your vault.'
        }
        if ($secret -isnot [Security.SecureString] -or $secret.Length -eq 0) {
            throw 'The saved file is not a nonempty protected SecureString. No environment variables were changed.'
        }
        return $secret
    }

    switch ($Action) {
        'Save' {
            Assert-StageConfig
            if ((Test-Path -LiteralPath $tokenPath) -and -not $Replace) {
                throw 'A saved stage token already exists. Use -Replace only when deliberately updating that saved token.'
            }
            $secret = $null
            $verified = $null
            $temporaryPath = $null
            try {
                if ($FromEnvironment) {
                    $selected = [Environment]::GetEnvironmentVariable('NPM_CONFIG_USERCONFIG', 'Process')
                    if ([string]::IsNullOrWhiteSpace($selected) -or
                        -not [string]::Equals([IO.Path]::GetFullPath($selected), $configPath, [StringComparison]::OrdinalIgnoreCase)) {
                        throw 'Select .npmrc-stage before saving from NPM_TOKEN; refusing to capture an unrelated session credential.'
                    }
                    $plain = [Environment]::GetEnvironmentVariable('NPM_TOKEN', 'Process')
                    if ([string]::IsNullOrWhiteSpace($plain) -or $plain -match '\s') {
                        throw 'NPM_TOKEN is empty or contains whitespace. Use the session where stage-only authentication succeeded.'
                    }
                    $secret = ConvertTo-SecureString -String $plain -AsPlainText -Force
                    $plain = $null
                } else {
                    $secret = Read-Host -Prompt 'Paste the Stage Only npm token here (hidden input)' -AsSecureString
                    if ($secret.Length -eq 0) {
                        throw 'No token was entered. Nothing was saved.'
                    }
                }
                $plain = [Net.NetworkCredential]::new('', $secret).Password
                if ([string]::IsNullOrWhiteSpace($plain) -or $plain -match '\s') {
                    throw 'The token is empty or contains whitespace. Nothing was saved.'
                }
                $plain = $null

                # Restrict the directory before writing any encrypted credential.
                $null = [IO.Directory]::CreateDirectory($storePath)
                $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
                $acl = [Security.AccessControl.DirectorySecurity]::new()
                $acl.SetAccessRuleProtection($true, $false)
                $inheritance = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
                $rule = [Security.AccessControl.FileSystemAccessRule]::new(
                    $sid, [Security.AccessControl.FileSystemRights]::FullControl, $inheritance,
                    [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow
                )
                $null = $acl.AddAccessRule($rule)
                [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($storePath), $acl)

                # Verify a protected temporary file before replacing stored data.
                $temporaryPath = Join-Path $storePath ('token-' + [guid]::NewGuid().ToString('N') + '.tmp')
                $secret | Export-Clixml -LiteralPath $temporaryPath -NoClobber
                $verified = Read-ProtectedToken -Path $temporaryPath
                if ([Net.NetworkCredential]::new('', $secret).Password -cne [Net.NetworkCredential]::new('', $verified).Password) {
                    throw 'Saved-token verification failed. No registry operation was performed.'
                }
                [IO.File]::Move($temporaryPath, $tokenPath, [bool]$Replace)
                $temporaryPath = $null
                Write-Host 'Stage token saved with Windows DPAPI and a user-only directory ACL. Original npm credentials were not changed.'
            } finally {
                if ($null -ne $verified) { $verified.Dispose() }
                if ($null -ne $secret) { $secret.Dispose() }
                if ($null -ne $temporaryPath -and [IO.File]::Exists($temporaryPath)) { [IO.File]::Delete($temporaryPath) }
                $plain = $null
            }
        }
        'Enter' {
            Assert-StageConfig
            $secret = Read-ProtectedToken
            try {
                $plain = [Net.NetworkCredential]::new('', $secret).Password
                if ([string]::IsNullOrWhiteSpace($plain) -or $plain -match '\s') {
                    throw 'Saved token is empty or contains whitespace. No environment variables were changed.'
                }
                if ($null -eq $session) {
                    $previous = @{}
                    foreach ($name in $environmentNames) {
                        $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
                    }
                    $global:MathJSLabNpmStageSession = @{ Previous = $previous }
                }
                $env:NPM_TOKEN = $plain
                $env:NPM_CONFIG_USERCONFIG = $configPath
                $env:NODE_USE_SYSTEM_CA = '1'
                Write-Host 'Stage credentials loaded for this PowerShell session. No npm command was executed.'
            } finally {
                $plain = $null
                $secret.Dispose()
            }
        }
        'Leave' {
            if ($null -ne $session) {
                foreach ($name in $environmentNames) {
                    [Environment]::SetEnvironmentVariable($name, $session.Previous[$name], 'Process')
                }
                Remove-Variable -Name MathJSLabNpmStageSession -Scope Global
            }
            Write-Host 'Previous session environment restored. Saved stage token and original npm credentials were not changed.'
        }
        'Status' {
            [pscustomobject]@{
                ProtectedTokenExists = Test-Path -LiteralPath $tokenPath -PathType Leaf
                StageConfigExists = Test-Path -LiteralPath $configPath -PathType Leaf
                SessionEntered = $null -ne $session
                NpmTokenPresent = -not [string]::IsNullOrWhiteSpace($env:NPM_TOKEN)
                StoragePath = $tokenPath
            }
        }
    }
}
