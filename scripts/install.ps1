# Puts CookSesh on this computer for the current user. No administrator rights
# are needed and nothing outside your own profile is touched:
#   - the app, in %LOCALAPPDATA%\Programs\CookSesh
#   - a Start menu and a desktop shortcut
#   - "Claude resume - CookSesh" in the right-click menu of folders
#   - an entry in Settings > Apps, to remove it again
# From a download: double-click "Install CookSesh.cmd".
# From source:     npm run build, then npm run install-app
$ErrorActionPreference = 'Stop'
$appId = 'com.cooksesh.app'
$src = @((Join-Path $PSScriptRoot 'CookSesh-win32-x64'), (Join-Path $PSScriptRoot '..\dist\CookSesh-win32-x64')) |
  Where-Object { Test-Path (Join-Path $_ 'CookSesh.exe') } | Select-Object -First 1
if (-not $src) { throw 'The built app was not found. From source, run "npm run build" first.' }
$dst = Join-Path $env:LOCALAPPDATA 'Programs\CookSesh'
$exe = Join-Path $dst 'CookSesh.exe'
if (Get-Process CookSesh -ErrorAction Ignore) { throw 'CookSesh is open. Close it, then run this again.' }

robocopy $src $dst /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying the app failed (robocopy $LASTEXITCODE)." }
Copy-Item (Join-Path $PSScriptRoot 'uninstall.ps1') $dst -Force
$version = (Get-Content (Join-Path $dst 'resources\app\package.json') -Raw | ConvertFrom-Json).version

# Shortcuts carry the app's ID, so Windows shows one taskbar button for the
# shortcut and the running app, and notifications appear under its name.
$shell = New-Object -ComObject WScript.Shell
$links = foreach ($folder in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
  $path = Join-Path $folder 'CookSesh.lnk'
  $link = $shell.CreateShortcut($path)
  $link.TargetPath = $exe; $link.WorkingDirectory = $env:USERPROFILE; $link.Description = 'Share a terminal or Claude Code session'
  $link.Save()
  $path
}
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class ShortcutId {
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PropertyKey { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit, Size = 24)] struct PropVariant { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr pointer; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    void GetCount(out uint count);
    void GetAt(uint index, out PropertyKey key);
    void GetValue(ref PropertyKey key, out PropVariant value);
    void SetValue(ref PropertyKey key, ref PropVariant value);
    void Commit();
  }
  static PropertyKey AppId = new PropertyKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
  public static void Set(string shortcut, string id) {
    var link = new ShellLink();
    ((IPersistFile)link).Load(shortcut, 2);
    var value = new PropVariant { vt = 31, pointer = Marshal.StringToCoTaskMemUni(id) };
    try { var store = (IPropertyStore)link; store.SetValue(ref AppId, ref value); store.Commit(); ((IPersistFile)link).Save(shortcut, true); }
    finally { Marshal.FreeCoTaskMem(value.pointer); }
  }
  public static string Get(string shortcut) {
    var link = new ShellLink();
    ((IPersistFile)link).Load(shortcut, 0);
    PropVariant value;
    ((IPropertyStore)link).GetValue(ref AppId, out value);
    return value.vt == 31 ? Marshal.PtrToStringUni(value.pointer) : null;
  }
}
'@
  foreach ($path in $links) { [ShortcutId]::Set($path, $appId) }
} catch { Write-Warning "The shortcuts work, but could not be tagged with the app's ID: $($_.Exception.Message)" }
$id = "HKCU:\Software\Classes\AppUserModelId\$appId"
New-Item -Path $id -Force | Out-Null
Set-ItemProperty -Path $id -Name 'DisplayName' -Value 'CookSesh'
Set-ItemProperty -Path $id -Name 'IconUri' -Value (Join-Path $dst 'resources\app\web\icon.png')

# Right-click a folder, or the empty space inside one. "\." after the folder
# keeps a drive root such as C:\ from breaking the quotes.
foreach ($place in @{ key = 'Directory\shell'; arg = '%1' }, @{ key = 'Directory\Background\shell'; arg = '%V' }) {
  $key = "HKCU:\Software\Classes\$($place.key)\CookSesh"
  New-Item -Path "$key\command" -Force | Out-Null
  Set-ItemProperty -Path $key -Name '(default)' -Value 'Claude resume - CookSesh'
  Set-ItemProperty -Path $key -Name 'Icon' -Value $exe
  Set-ItemProperty -Path "$key\command" -Name '(default)' -Value "`"$exe`" --mode=claude-resume --bypass `"--cwd=$($place.arg)\.`""
}

$remove = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\CookSesh'
New-Item -Path $remove -Force | Out-Null
Set-ItemProperty -Path $remove -Name 'DisplayName' -Value 'CookSesh'
Set-ItemProperty -Path $remove -Name 'DisplayVersion' -Value $version
Set-ItemProperty -Path $remove -Name 'Publisher' -Value 'CookSesh'
Set-ItemProperty -Path $remove -Name 'DisplayIcon' -Value $exe
Set-ItemProperty -Path $remove -Name 'InstallLocation' -Value $dst
Set-ItemProperty -Path $remove -Name 'UninstallString' -Value "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$dst\uninstall.ps1`""
Set-ItemProperty -Path $remove -Name 'NoModify' -Value 1 -Type DWord
Set-ItemProperty -Path $remove -Name 'NoRepair' -Value 1 -Type DWord
Set-ItemProperty -Path $remove -Name 'EstimatedSize' -Value ([int]((Get-ChildItem $dst -Recurse -File | Measure-Object Length -Sum).Sum / 1KB)) -Type DWord

"CookSesh $version is installed. Find it in the Start menu, or right-click a folder."
exit 0
