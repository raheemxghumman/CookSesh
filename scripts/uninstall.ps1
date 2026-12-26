# Removes everything install.ps1 added: the app, its shortcuts, its right-click
# entries and its settings (your name, recent sessions and their room links).
if (Get-Process CookSesh -ErrorAction Ignore) { throw 'CookSesh is open. Close it, then run this again.' }
Set-Location $env:TEMP
foreach ($k in 'Directory\shell\CookSesh', 'Directory\Background\shell\CookSesh', 'AppUserModelId\com.cooksesh.app') {
  Remove-Item "HKCU:\Software\Classes\$k" -Recurse -ErrorAction Ignore
}
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\CookSesh' -Recurse -ErrorAction Ignore
foreach ($f in 'Desktop', 'Programs') { Remove-Item (Join-Path ([Environment]::GetFolderPath($f)) 'CookSesh.lnk') -ErrorAction Ignore }
Remove-Item (Join-Path $env:LOCALAPPDATA 'Programs\CookSesh') -Recurse -Force -ErrorAction Ignore
Remove-Item (Join-Path $env:APPDATA 'CookSesh') -Recurse -Force -ErrorAction Ignore
'CookSesh was removed.'
