$ErrorActionPreference = 'Stop'
$taskAppRoot = $PSScriptRoot
$taskBin = Join-Path $taskAppRoot 'bin'
[IO.Directory]::CreateDirectory($taskBin) | Out-Null
Add-Type -AssemblyName System.Drawing
$taskIconBitmap = [Drawing.Bitmap]::new(64,64)
$taskGraphics = [Drawing.Graphics]::FromImage($taskIconBitmap)
$taskGraphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$taskGraphics.Clear([Drawing.Color]::FromArgb(89,65,193))
$taskPen = [Drawing.Pen]::new([Drawing.Color]::White,4)
$taskPen.StartCap = $taskPen.EndCap = [Drawing.Drawing2D.LineCap]::Round
$taskGraphics.DrawLine($taskPen,32,13,32,39)
$taskGraphics.DrawLines($taskPen,[Drawing.Point[]]@([Drawing.Point]::new(22,30),[Drawing.Point]::new(32,40),[Drawing.Point]::new(42,30)))
$taskGraphics.DrawLines($taskPen,[Drawing.Point[]]@([Drawing.Point]::new(17,44),[Drawing.Point]::new(17,51),[Drawing.Point]::new(47,51),[Drawing.Point]::new(47,44)))
$taskIcon = [Drawing.Icon]::FromHandle($taskIconBitmap.GetHicon())
$taskIconPath = Join-Path $taskBin 'app.ico'
$taskIconStream = [IO.File]::Create($taskIconPath)
try { $taskIcon.Save($taskIconStream) } finally { $taskIconStream.Dispose(); $taskIcon.Dispose(); $taskGraphics.Dispose(); $taskPen.Dispose(); $taskIconBitmap.Dispose() }
$taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$taskVersion = [IO.File]::ReadAllText((Join-Path (Split-Path -Parent $taskAppRoot) 'release-version.txt')).Trim()
if ($taskVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'release-version.txt must contain a numeric three-part version.' }
$taskVersionInfo = Join-Path $taskBin 'VersionInfo.generated.cs'
[IO.File]::WriteAllText($taskVersionInfo, ('using System.Reflection; [assembly:AssemblyVersion("'+$taskVersion+'.0")] [assembly:AssemblyFileVersion("'+$taskVersion+'.0")]'), [Text.UTF8Encoding]::new($false))
$taskExe = Join-Path $taskBin 'Clip Downloader.exe'
$taskShared = @('DownloaderEngine.cs','AppSettings.cs','AppPaths.cs','AppUpdateEngine.cs','AppUpdateConfig.cs') | ForEach-Object { Join-Path $taskAppRoot $_ }
$taskReferences = @('/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Security.dll')
& $taskCompiler /nologo /target:winexe /platform:anycpu /langversion:5 /optimize+ /utf8output "/win32manifest:$(Join-Path $taskAppRoot 'app.manifest')" "/win32icon:$taskIconPath" $taskReferences "/out:$taskExe" (Join-Path $taskAppRoot 'MainForm.cs') (Join-Path $taskAppRoot 'SitesForm.cs') (Join-Path $taskAppRoot 'LicenseClient.cs') (Join-Path $taskAppRoot 'LicenseForm.cs') (Join-Path $taskAppRoot 'CloudPreferences.cs') $taskVersionInfo $taskShared
if ($LASTEXITCODE -ne 0) { throw 'App compilation failed.' }
Copy-Item -LiteralPath (Join-Path $taskAppRoot 'Clip Downloader.exe.config') -Destination (Join-Path $taskBin 'Clip Downloader.exe.config') -Force
$taskUpdater = Join-Path $taskBin 'Clip Downloader.Updater.exe'
& $taskCompiler /nologo /target:winexe /platform:anycpu /langversion:5 /optimize+ /utf8output /main:ClipDownloader.UpdateApplier "/win32manifest:$(Join-Path $taskAppRoot 'app.manifest')" "/win32icon:$taskIconPath" $taskReferences "/out:$taskUpdater" (Join-Path $taskAppRoot 'UpdateApplier.cs') $taskVersionInfo $taskShared
if ($LASTEXITCODE -ne 0) { throw 'Updater helper compilation failed.' }
Copy-Item -LiteralPath (Join-Path $taskAppRoot 'Clip Downloader.exe.config') -Destination (Join-Path $taskBin 'Clip Downloader.Updater.exe.config') -Force
Write-Output $taskExe
