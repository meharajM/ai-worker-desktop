$ErrorActionPreference = 'Stop'
$localInstaller = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'install.ps1' } else { $null }
if ($localInstaller -and (Test-Path $localInstaller)) {
    & $localInstaller
} else {
    $installerScript = Invoke-RestMethod 'https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1'
    Invoke-Expression $installerScript
}
