param(
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

$tauriArgs = @{}
if ($SkipTests) {
    $tauriArgs['SkipTests'] = $true
}

& (Join-Path $PSScriptRoot 'package-tauri.ps1') @tauriArgs
exit $LASTEXITCODE
