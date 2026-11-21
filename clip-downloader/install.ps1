$ErrorActionPreference = 'Stop'
$taskInstall = 'E:\Apps\Clip Downloader'
$taskExecutable = Join-Path $taskInstall 'Clip Downloader.exe'
if (-not (Test-Path -LiteralPath 'E:\' -PathType Container)) { throw 'Connect drive E: before installing.' }
$taskFiles = @('Clip Downloader.exe','Clip Downloader.exe.config','app.ico','Clip Downloader.Updater.exe','Clip Downloader.Updater.exe.config')
foreach ($taskFile in $taskFiles) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot ('bin\' + $taskFile)) -PathType Leaf)) { throw 'Run build.ps1 first to build the complete application and update helper.' }
}
$taskAppVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $PSScriptRoot 'bin\Clip Downloader.exe')).FileVersion
$taskHelperVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $PSScriptRoot 'bin\Clip Downloader.Updater.exe')).FileVersion
if ($taskAppVersion -ne $taskHelperVersion) { throw 'The application and update helper versions differ. Run build.ps1 again.' }
[IO.Directory]::CreateDirectory($taskInstall) | Out-Null
foreach ($taskFile in $taskFiles) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('bin\' + $taskFile)) -Destination (Join-Path $taskInstall $taskFile) -Force
}
$taskShell = New-Object -ComObject WScript.Shell
foreach ($taskFolder in @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))) {
    $taskShortcut = $taskShell.CreateShortcut((Join-Path $taskFolder 'Clip Downloader.lnk'))
    $taskShortcut.TargetPath = $taskExecutable
    $taskShortcut.WorkingDirectory = $taskInstall
    $taskShortcut.IconLocation = $taskExecutable + ',0'
    $taskShortcut.Description = 'Paste a video link and save it to your Clips folder.'
    $taskShortcut.WindowStyle = 1
    $taskShortcut.Save()
}
Write-Output $taskExecutable
