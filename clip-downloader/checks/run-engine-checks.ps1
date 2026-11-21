param([switch]$Network)
$ErrorActionPreference = 'Stop'
$taskApp = Split-Path -Parent $PSScriptRoot
$taskEngine = Join-Path $taskApp 'DownloaderEngine.cs'
$taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$taskDefinitions = @(
    @{ Source=(Join-Path $taskApp 'EngineChecks.cs'); Exe=(Join-Path $taskApp 'EngineChecks.exe') },
    @{ Source=(Join-Path $PSScriptRoot 'UpdateNetworkChecks.cs'); Exe=(Join-Path $PSScriptRoot 'UpdateNetworkChecks.exe') },
    @{ Source=(Join-Path $PSScriptRoot 'LoopbackChecks.cs'); Exe=(Join-Path $PSScriptRoot 'LoopbackChecks.exe') }
)
foreach ($taskCheck in $taskDefinitions) {
    & $taskCompiler /nologo /target:exe /langversion:5 /r:System.Web.Extensions.dll ('/out:'+$taskCheck.Exe) $taskEngine (Join-Path $taskApp 'AppPaths.cs') (Join-Path $taskApp 'AppSettings.cs') $taskCheck.Source
    if ($LASTEXITCODE -ne 0) { throw ('Check compilation failed: '+$taskCheck.Source) }
    if ($Network -and $taskCheck.Source.EndsWith('\EngineChecks.cs')) { & $taskCheck.Exe --network }
    else { & $taskCheck.Exe }
    if ($LASTEXITCODE -ne 0) { throw ('Checks failed: '+$taskCheck.Exe) }
}
'All engine checks passed. Media and HTTP fault tests used loopback fixtures; no update was installed.'
