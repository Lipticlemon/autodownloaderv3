param(
    [string]$CompilerPath,
    [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$taskAppRoot = $PSScriptRoot
$taskInstallerRoot = Join-Path $taskAppRoot 'installer'
$taskVersion = [IO.File]::ReadAllText((Join-Path (Split-Path -Parent $taskAppRoot) 'release-version.txt')).Trim()
if ($taskVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid release-version.txt version.' }
if (-not $SkipBuild) { & (Join-Path $taskAppRoot 'build.ps1') }
if ([string]::IsNullOrWhiteSpace($CompilerPath)) {
    $taskCompilerCommand = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($taskCompilerCommand) { $CompilerPath = $taskCompilerCommand.Source }
    else {
        $taskCandidates = @((Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'), 'E:\Apps\ClipDownloaderBuildTools\InnoSetup6\ISCC.exe')
        $CompilerPath = $taskCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
}
if ([string]::IsNullOrWhiteSpace($CompilerPath) -or -not (Test-Path -LiteralPath $CompilerPath -PathType Leaf)) {
    throw 'Install Inno Setup 6.7.4 or later from https://jrsoftware.org/inno-setup/downloads, then pass its ISCC.exe path using -CompilerPath.'
}
$taskDependency = Get-Content -LiteralPath (Join-Path $taskInstallerRoot 'dependencies.json') -Raw | ConvertFrom-Json
$taskInclude = @()
foreach ($taskComponent in @(@('YtDlp',$taskDependency.ytDlp),@('Node',$taskDependency.node),@('Ffmpeg',$taskDependency.ffmpeg))) {
    if ($taskComponent[1].url -notmatch '^https://' -or $taskComponent[1].sha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Invalid locked dependency metadata.' }
    $taskInclude += '#define ' + $taskComponent[0] + 'Url "' + $taskComponent[1].url + '"'
    $taskInclude += '#define ' + $taskComponent[0] + 'Sha256 "' + $taskComponent[1].sha256 + '"'
    if ($taskComponent[1].root) { $taskInclude += '#define ' + $taskComponent[0] + 'Root "' + $taskComponent[1].root + '"' }
}
[IO.File]::WriteAllLines((Join-Path $taskInstallerRoot 'dependencies.generated.iss'),$taskInclude,[Text.UTF8Encoding]::new($false))
$taskAppFileVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $taskAppRoot 'bin\Clip Downloader.exe')).FileVersion
if ($taskAppFileVersion -ne ($taskVersion+'.0')) { throw 'Build the application with the current release-version.txt before creating Setup.' }
$taskHelperFileVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $taskAppRoot 'bin\Clip Downloader.Updater.exe')).FileVersion
if ($taskHelperFileVersion -ne $taskAppFileVersion) { throw 'Build the application and updater helper together before creating Setup.' }
& $CompilerPath ('/DAppVersion='+$taskVersion) (Join-Path $taskInstallerRoot 'ClipDownloader.iss')
if ($LASTEXITCODE -ne 0) { throw 'Installer compilation failed.' }
$taskInstallerName = 'ClipDownloaderSetup-'+$taskVersion+'.exe'
$taskInstaller = Join-Path $taskAppRoot ('dist\'+$taskInstallerName)
if (-not (Test-Path -LiteralPath $taskInstaller -PathType Leaf)) { throw 'The compiler did not produce the expected versioned installer.' }
$taskInstallerHash = (Get-FileHash -LiteralPath $taskInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($taskInstaller + '.sha256'),($taskInstallerHash + '  '+$taskInstallerName + [Environment]::NewLine),[Text.UTF8Encoding]::new($false))
Write-Output $taskInstaller
