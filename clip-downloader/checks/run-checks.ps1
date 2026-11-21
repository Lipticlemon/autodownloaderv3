param([switch]$Network)
$ErrorActionPreference = 'Stop'
$taskApp = Split-Path -Parent $PSScriptRoot
$taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& (Join-Path $taskApp 'build.ps1')
& (Join-Path $PSScriptRoot 'run-engine-checks.ps1') -Network:$Network
$taskSettingsCheck = Join-Path $PSScriptRoot 'SettingsChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /r:System.Web.Extensions.dll ('/out:'+$taskSettingsCheck) (Join-Path $taskApp 'AppSettings.cs') (Join-Path $taskApp 'AppPaths.cs') (Join-Path $PSScriptRoot 'SettingsChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'Settings checks failed to compile.' }
& $taskSettingsCheck
if ($LASTEXITCODE -ne 0) { throw 'Settings checks failed.' }
$taskPathsCheck = Join-Path $PSScriptRoot 'AppPathsChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /r:System.Web.Extensions.dll ('/out:'+$taskPathsCheck) (Join-Path $taskApp 'AppSettings.cs') (Join-Path $taskApp 'AppPaths.cs') (Join-Path $PSScriptRoot 'AppPathsChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'Path checks failed to compile.' }
& $taskPathsCheck
if ($LASTEXITCODE -ne 0) { throw 'Path checks failed.' }
$taskGuiCheck = Join-Path $PSScriptRoot 'GuiBehaviorChecks.exe'
$taskSources = @('MainForm.cs','LicenseClient.cs','LicenseForm.cs','CloudPreferences.cs','DownloaderEngine.cs','AppSettings.cs','AppPaths.cs','SitesForm.cs','AppUpdateEngine.cs','AppUpdateConfig.cs','bin\VersionInfo.generated.cs') | ForEach-Object { Join-Path $taskApp $_ }
$taskReferences = @('/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:Microsoft.CSharp.dll','/r:System.Security.dll')
& $taskCompiler /nologo /target:exe /langversion:5 /main:GuiBehaviorChecks $taskReferences ('/win32manifest:'+(Join-Path $taskApp 'app.manifest')) ('/out:'+$taskGuiCheck) $taskSources (Join-Path $PSScriptRoot 'GuiBehaviorChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'GUI checks failed to compile.' }
& $taskGuiCheck
if ($LASTEXITCODE -ne 0) { throw 'GUI behavior checks failed.' }
& (Join-Path $PSScriptRoot 'GuiFeatureChecks.ps1')
$taskLicenseCheck = Join-Path $PSScriptRoot 'LicenseChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /r:System.Web.Extensions.dll /r:System.Security.dll ('/out:'+$taskLicenseCheck) (Join-Path $taskApp 'LicenseClient.cs') (Join-Path $PSScriptRoot 'LicenseChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'License checks failed to compile.' }
& $taskLicenseCheck
if ($LASTEXITCODE -ne 0) { throw 'License checks failed.' }
$taskCloudCheck = Join-Path $PSScriptRoot 'CloudPreferencesChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /r:System.Web.Extensions.dll ('/out:'+$taskCloudCheck) (Join-Path $taskApp 'CloudPreferences.cs') (Join-Path $taskApp 'AppSettings.cs') (Join-Path $PSScriptRoot 'CloudPreferencesChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'Cloud preference checks failed to compile.' }
& $taskCloudCheck
if ($LASTEXITCODE -ne 0) { throw 'Cloud preference checks failed.' }
$taskLicenseFormCheck = Join-Path $PSScriptRoot 'LicenseFormChecks.exe'
& $taskCompiler /nologo /target:exe /langversion:5 /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.Security.dll ('/out:'+$taskLicenseFormCheck) (Join-Path $taskApp 'LicenseClient.cs') (Join-Path $taskApp 'LicenseForm.cs') (Join-Path $PSScriptRoot 'LicenseFormChecks.cs')
if ($LASTEXITCODE -ne 0) { throw 'License form checks failed to compile.' }
& $taskLicenseFormCheck
if ($LASTEXITCODE -ne 0) { throw 'License form checks failed.' }
$taskAppCheckSource = Join-Path $PSScriptRoot 'AppUpdateChecks.cs'
if (Test-Path -LiteralPath $taskAppCheckSource) {
    $taskAppCheck = Join-Path $PSScriptRoot 'AppUpdateChecks.exe'
    $taskUpdateSources = @('DownloaderEngine.cs','AppSettings.cs','AppPaths.cs','AppUpdateEngine.cs','AppUpdateConfig.cs','UpdateApplier.cs') | ForEach-Object { Join-Path $taskApp $_ }
    & $taskCompiler /nologo /target:exe /langversion:5 /main:AppUpdateChecks $taskReferences ('/out:'+$taskAppCheck) $taskUpdateSources $taskAppCheckSource
    if ($LASTEXITCODE -ne 0) { throw 'Application update checks failed to compile.' }
    & $taskAppCheck
    if ($LASTEXITCODE -ne 0) { throw 'Application update checks failed.' }
}
'All application checks passed. Tests used isolated fixtures; no installed user app or public-site video was changed.'
