$ErrorActionPreference = 'Stop'
$taskPublisher = Join-Path (Split-Path -Parent $PSScriptRoot) 'publish-release.ps1'
if (-not (Test-Path -LiteralPath $taskPublisher -PathType Leaf)) { throw 'Release publisher is missing.' }
$taskNode = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $taskNode) { throw 'Install Node.js 18 or later to run the Worker contract checks.' }
$taskTestRoot = Join-Path $PSScriptRoot ('runs\' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($taskTestRoot) | Out-Null
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskKey = [Security.Cryptography.RSACryptoServiceProvider]::new(3072)
$taskKey.PersistKeyInCsp = $false
$taskKeyFile = Join-Path $taskTestRoot 'test-key.dpapi'
try {
    $taskPrivateBytes = [Text.Encoding]::UTF8.GetBytes($taskKey.ToXmlString($true))
    try {
        $taskProtected = [Security.Cryptography.ProtectedData]::Protect($taskPrivateBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
        [IO.File]::WriteAllBytes($taskKeyFile, $taskProtected)
    } finally { [Array]::Clear($taskPrivateBytes, 0, $taskPrivateBytes.Length) }
    $taskBin = Join-Path $taskTestRoot 'bin'
    [IO.Directory]::CreateDirectory($taskBin) | Out-Null
    $taskCompiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $taskSource = Join-Path $taskTestRoot 'fixture.cs'
    $taskFixtureSource = 'using System.Reflection; [assembly:AssemblyFileVersion("1.1.0.0")] class Fixture { static void Main(){} } namespace ClipDownloader { public static class AppUpdateConfig { public const string PublicKeyXml = @"' + $taskKey.ToXmlString($false) + '"; } }'
    [IO.File]::WriteAllText($taskSource, $taskFixtureSource)
    & $taskCompiler /nologo /target:exe ('/out:' + (Join-Path $taskBin 'Clip Downloader.exe')) $taskSource
    if ($LASTEXITCODE -ne 0) { throw 'Fixture compilation failed.' }
    Copy-Item -LiteralPath (Join-Path $taskBin 'Clip Downloader.exe') -Destination (Join-Path $taskBin 'Clip Downloader.Updater.exe')
    foreach ($taskName in @('Clip Downloader.exe.config','Clip Downloader.Updater.exe.config','app.ico')) { [IO.File]::WriteAllText((Join-Path $taskBin $taskName), 'synthetic fixture') }
    [IO.File]::WriteAllText((Join-Path $taskBin 'settings.json'), 'MUST NOT SHIP')
    [IO.Directory]::CreateDirectory((Join-Path $taskBin 'tools')) | Out-Null
    [IO.File]::WriteAllText((Join-Path $taskBin 'tools\private.txt'), 'MUST NOT SHIP')
    $taskOutput = Join-Path $taskTestRoot 'release'
    $taskResult = & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory $taskOutput -BaseUrl 'https://updates.example.invalid' -Notes 'Publisher test __ENVELOPE_JSON__'
    $taskEnvelope = Get-Content -LiteralPath (Join-Path $taskOutput 'latest.json') -Raw | ConvertFrom-Json
    $taskPayload = [Convert]::FromBase64String($taskEnvelope.payload)
    $taskSignature = [Convert]::FromBase64String($taskEnvelope.signature)
    if (-not $taskKey.VerifyData($taskPayload, [Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'), $taskSignature)) { throw 'Release signature did not verify.' }
    $taskManifest = [Text.Encoding]::UTF8.GetString($taskPayload) | ConvertFrom-Json
    if ($taskManifest.schema -ne 1 -or $taskManifest.version -ne '1.1.0' -or $taskManifest.url -ne 'https://updates.example.invalid/packages/1.1.0.zip') { throw 'Manifest schema, version or URL is wrong.' }
    if ($taskResult.Deployed) { throw 'The test publisher deployed unexpectedly.' }
    $taskZip = Join-Path $taskOutput '1.1.0.zip'
    if ($taskManifest.sha256 -ne (Get-FileHash -LiteralPath $taskZip).Hash.ToLowerInvariant() -or $taskManifest.size -ne (Get-Item -LiteralPath $taskZip).Length) { throw 'Package hash or byte count is wrong.' }
    $taskArchive = [IO.Compression.ZipFile]::OpenRead($taskZip)
    try {
        $taskNames = @($taskArchive.Entries.FullName | Sort-Object)
        $taskExpected = @('Clip Downloader.exe','Clip Downloader.exe.config','Clip Downloader.Updater.exe','Clip Downloader.Updater.exe.config','app.ico') | Sort-Object
        if (@(Compare-Object $taskNames $taskExpected).Count -gt 0) { throw 'Package contains unexpected files or misses an app file.' }
    } finally { $taskArchive.Dispose() }
    $taskWorker = [IO.File]::ReadAllText((Join-Path $taskOutput 'worker.generated.mjs'))
    if ($taskWorker.Contains('MUST NOT SHIP') -or $taskWorker.Contains('<RSAKeyValue>')) { throw 'Worker contains a personal setting or signing key.' }
    & $taskNode.Source (Join-Path $PSScriptRoot 'worker-checks.mjs') $taskOutput
    if ($LASTEXITCODE -ne 0) { throw 'Worker contract checks failed.' }

    # The same file bytes remain the same release even after source timestamps change.
    (Get-Item -LiteralPath (Join-Path $taskBin 'app.ico')).LastWriteTimeUtc = [DateTime]::UtcNow.AddDays(1)
    $taskRepeated = & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory $taskOutput -BaseUrl 'https://updates.example.invalid'
    if ($taskRepeated.SHA256 -ne $taskManifest.sha256) { throw 'Identical release bytes produced a different ZIP.' }
    $taskOtherKey = [Security.Cryptography.RSACryptoServiceProvider]::new(3072)
    $taskOtherKey.PersistKeyInCsp = $false
    $taskOtherKeyFile = Join-Path $taskTestRoot 'other-test-key.dpapi'
    try {
        $taskOtherBytes = [Text.Encoding]::UTF8.GetBytes($taskOtherKey.ToXmlString($true))
        try {
            [IO.File]::WriteAllBytes($taskOtherKeyFile, [Security.Cryptography.ProtectedData]::Protect($taskOtherBytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))
        } finally { [Array]::Clear($taskOtherBytes, 0, $taskOtherBytes.Length) }
        $taskRejected = $false
        try { & $taskPublisher -SigningKeyPath $taskOtherKeyFile -BinDirectory $taskBin -OutputDirectory (Join-Path $taskTestRoot 'wrong-key') -BaseUrl 'https://updates.example.invalid' | Out-Null } catch { $taskRejected = $true }
        if (-not $taskRejected) { throw 'A key that differs from the compiled public key was accepted.' }
    } finally {
        $taskOtherKey.Dispose()
        if (Test-Path -LiteralPath $taskOtherKeyFile -PathType Leaf) { Remove-Item -LiteralPath $taskOtherKeyFile }
    }
    [IO.File]::WriteAllText((Join-Path $taskBin 'app.ico'), 'changed bytes')
    $taskRejected = $false
    try { & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory $taskOutput -BaseUrl 'https://updates.example.invalid' | Out-Null } catch { $taskRejected = $true }
    if (-not $taskRejected -or (Get-FileHash -LiteralPath $taskZip).Hash.ToLowerInvariant() -ne $taskManifest.sha256) { throw 'An existing version was replaced with changed package bytes.' }
    foreach ($taskInvalidOrigin in @('http://updates.example.invalid', 'https://user@updates.example.invalid', 'https://updates.example.invalid/path', 'https://updates.example.invalid/?token=x', 'https://updates.example.invalid/#fragment')) {
        $taskRejected = $false
        try { & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory (Join-Path $taskTestRoot 'invalid-origin') -BaseUrl $taskInvalidOrigin | Out-Null } catch { $taskRejected = $true }
        if (-not $taskRejected) { throw ('An invalid release origin was accepted: ' + $taskInvalidOrigin) }
    }
    $taskRejected = $false
    try { & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory (Join-Path $taskTestRoot 'wrong-version') -BaseUrl 'https://updates.example.invalid' -Version '1.2.0' | Out-Null } catch { $taskRejected = $true }
    if (-not $taskRejected) { throw 'A manifest/binary version mismatch was accepted.' }
    [IO.File]::WriteAllText($taskSource, 'using System.Reflection; [assembly:AssemblyFileVersion("1.2.0.0")] class Fixture { static void Main(){} }')
    & $taskCompiler /nologo /target:exe ('/out:' + (Join-Path $taskBin 'Clip Downloader.Updater.exe')) $taskSource
    if ($LASTEXITCODE -ne 0) { throw 'Mismatched helper fixture compilation failed.' }
    $taskRejected = $false
    try { & $taskPublisher -SigningKeyPath $taskKeyFile -BinDirectory $taskBin -OutputDirectory (Join-Path $taskTestRoot 'wrong-helper') -BaseUrl 'https://updates.example.invalid' | Out-Null } catch { $taskRejected = $true }
    if (-not $taskRejected) { throw 'A mismatched updater helper version was accepted.' }
    'PASS release signature, pinned signing key, exact five-file ZIP, private-data exclusion, checksum/size, deterministic re-run, immutable version, HTTPS origin, and app/helper version enforcement.'
} finally {
    $taskKey.Dispose()
    if (Test-Path -LiteralPath $taskKeyFile -PathType Leaf) { Remove-Item -LiteralPath $taskKeyFile }
}
