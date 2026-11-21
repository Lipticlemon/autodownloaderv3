$ErrorActionPreference = 'Stop'
$taskApp = Split-Path -Parent $PSScriptRoot
$taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$taskSources = @('MainForm.cs','LicenseClient.cs','LicenseForm.cs','CloudPreferences.cs','DownloaderEngine.cs','AppSettings.cs','AppPaths.cs','SitesForm.cs','AppUpdateEngine.cs','AppUpdateConfig.cs','bin\VersionInfo.generated.cs') | ForEach-Object { Join-Path $taskApp $_ }
$taskCheck = Join-Path $PSScriptRoot 'GuiFeatureChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /main:GuiFeatureChecks /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Security.dll ('/out:'+$taskCheck) $taskSources (Join-Path $PSScriptRoot 'GuiFeatureChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'GUI feature checks failed to compile.' }
& $taskCheck
if ($LASTEXITCODE -ne 0) { throw 'GUI feature checks failed.' }
