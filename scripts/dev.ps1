$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')
Set-Location $projectRoot
Initialize-BundledTools
& npm run tauri -- dev
exit $LASTEXITCODE
