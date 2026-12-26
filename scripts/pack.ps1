# Packs the built app and its installer into one zip for a GitHub release.
#   npm run build, then npm run pack
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..'
$app = Join-Path $root 'dist\CookSesh-win32-x64'
if (-not (Test-Path "$app\CookSesh.exe")) { throw 'Run "npm run build" first.' }
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$stage = Join-Path $root "dist\CookSesh-$version"
$zip = "$stage-win-x64.zip"
Remove-Item $stage, $zip -Recurse -Force -ErrorAction Ignore
New-Item $stage -ItemType Directory | Out-Null
robocopy $app (Join-Path $stage 'CookSesh-win32-x64') /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copy failed ($LASTEXITCODE)" }
Copy-Item (Join-Path $PSScriptRoot 'install.ps1'), (Join-Path $PSScriptRoot 'uninstall.ps1'), (Join-Path $PSScriptRoot 'Install CookSesh.cmd'), (Join-Path $root 'LICENSE'), (Join-Path $root 'THIRD-PARTY-NOTICES.md') $stage
& "$env:SystemRoot\System32\tar.exe" -a -c -f $zip -C (Join-Path $root 'dist') "CookSesh-$version"
if ($LASTEXITCODE) { throw 'Zipping failed.' }
Remove-Item $stage -Recurse -Force
"$zip ($([math]::Round((Get-Item $zip).Length / 1MB)) MB)"
exit 0
