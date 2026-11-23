param(
    [string]$SigningKeyPath = (Join-Path $env:LOCALAPPDATA 'ClipDownloaderPublisher\signing-key.dpapi'),
    [string]$BaseUrl = 'https://autodownloader-updates.digital-world-9896a4.workers.dev',
    [string]$BinDirectory = (Join-Path (Split-Path -Parent $PSScriptRoot) 'clip-downloader\bin'),
    [string]$OutputDirectory,
    [string]$Version,
    [string]$Notes = 'Application improvements and fixes.',
    [switch]$Deploy,
    [string]$AccountId = '9896a4c0c345223437f41149b497c25e',
    [string]$WorkerName = 'autodownloader-updates'
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -eq 'Core') { throw 'Run publish-release.ps1 with Windows PowerShell 5.1 (powershell.exe) for reflection-only executable inspection.' }
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Get-TaskVersion([string]$Value) {
    if ($Value -notmatch '^\d+\.\d+\.\d+(?:\.\d+)?$') { throw 'Use a numeric version such as 1.1.0.' }
    $taskParsed = [Version]$Value
    return [Version]::new($taskParsed.Major, $taskParsed.Minor, [math]::Max(0, $taskParsed.Build), [math]::Max(0, $taskParsed.Revision))
}

function Test-TaskCompiledTrust([string]$Executable, [Security.Cryptography.RSAParameters]$SigningPublic) {
    # Reflection-only loading inspects the constant without running application code.
    $taskTrustBytes = [IO.File]::ReadAllBytes($Executable)
    $taskTrustHasher = [Security.Cryptography.SHA256]::Create()
    try { $taskTrustCacheName = 'ClipDownloaderPublisher.PublicKey.' + [Convert]::ToBase64String($taskTrustHasher.ComputeHash($taskTrustBytes)) } finally { $taskTrustHasher.Dispose() }
    # Reuse metadata only for exactly identical bytes; no disk file stays locked.
    $taskPinnedXml = [AppDomain]::CurrentDomain.GetData($taskTrustCacheName)
    if (-not $taskPinnedXml) {
        $taskAssembly = [Reflection.Assembly]::ReflectionOnlyLoad($taskTrustBytes)
        $taskTrustType = $taskAssembly.GetType('ClipDownloader.AppUpdateConfig', $false)
        if (-not $taskTrustType) { throw 'The built application is missing its application-update trust configuration.' }
        $taskTrustField = $taskTrustType.GetField('PublicKeyXml')
        if (-not $taskTrustField -or -not $taskTrustField.IsLiteral) { throw 'The built application is missing its pinned update public key.' }
        $taskPinnedXml = [string]$taskTrustField.GetRawConstantValue()
        [AppDomain]::CurrentDomain.SetData($taskTrustCacheName, $taskPinnedXml)
    }
    $taskPinned = [Security.Cryptography.RSACryptoServiceProvider]::new()
    $taskPinned.PersistKeyInCsp = $false
    try {
        $taskPinned.FromXmlString([string]$taskPinnedXml)
        $taskExpected = $taskPinned.ExportParameters($false)
        if ([Convert]::ToBase64String($taskExpected.Modulus) -ne [Convert]::ToBase64String($SigningPublic.Modulus) -or [Convert]::ToBase64String($taskExpected.Exponent) -ne [Convert]::ToBase64String($SigningPublic.Exponent)) {
            throw 'The signing key does not match the public key pinned in the built application and helper.'
        }
    } finally { $taskPinned.Dispose() }
}

$taskBase = $null
if (-not [Uri]::TryCreate($BaseUrl, [UriKind]::Absolute, [ref]$taskBase) -or $taskBase.Scheme -ne 'https' -or $taskBase.UserInfo -or $taskBase.Query -or $taskBase.Fragment -or $taskBase.AbsolutePath -ne '/') {
    throw 'BaseUrl must be an HTTPS origin without credentials, path, query, or fragment.'
}
$BaseUrl = $taskBase.GetLeftPart([UriPartial]::Authority)
$taskAllowed = @('Clip Downloader.exe','Clip Downloader.exe.config','app.ico','Clip Downloader.Updater.exe','Clip Downloader.Updater.exe.config')
foreach ($taskName in $taskAllowed) {
    $taskSource = Get-Item -LiteralPath (Join-Path $BinDirectory $taskName)
    if ($taskSource.PSIsContainer -or ($taskSource.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw ('Release input is not a regular file: ' + $taskName) }
}
$taskBinaryVersion = Get-TaskVersion ([Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $BinDirectory 'Clip Downloader.exe')).FileVersion)
$taskHelperVersion = Get-TaskVersion ([Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $BinDirectory 'Clip Downloader.Updater.exe')).FileVersion)
if ($taskHelperVersion -ne $taskBinaryVersion) { throw 'The application and updater helper file versions must match. Build both before publishing.' }
if ([string]::IsNullOrWhiteSpace($Version)) {
    $Version = if ($taskBinaryVersion.Revision -eq 0) { '{0}.{1}.{2}' -f $taskBinaryVersion.Major,$taskBinaryVersion.Minor,$taskBinaryVersion.Build } else { $taskBinaryVersion.ToString() }
}
if ((Get-TaskVersion $Version) -ne $taskBinaryVersion) { throw 'The release version must match the built application file version.' }
if ($Notes.Length -gt 4000) { throw 'Keep release notes under 4000 characters.' }
if ([string]::IsNullOrWhiteSpace($OutputDirectory)) { $OutputDirectory = Join-Path $PSScriptRoot ('releases\' + $Version) }
[IO.Directory]::CreateDirectory($OutputDirectory) | Out-Null
$taskArchivePath = Join-Path $OutputDirectory ($Version + '.zip')
$taskTemporary = Join-Path $OutputDirectory ('.package-' + [Guid]::NewGuid().ToString('N') + '.zip')
$taskStream = [IO.File]::Open($taskTemporary, [IO.FileMode]::CreateNew, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
    $taskArchive = [IO.Compression.ZipArchive]::new($taskStream, [IO.Compression.ZipArchiveMode]::Create, $true)
    try {
        foreach ($taskName in $taskAllowed) {
            $taskEntry = $taskArchive.CreateEntry($taskName, [IO.Compression.CompressionLevel]::Optimal)
            # Stable timestamps make re-running a release with the same bytes safe.
            $taskEntry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $taskInput = [IO.File]::OpenRead((Join-Path $BinDirectory $taskName))
            try {
                $taskOutput = $taskEntry.Open()
                try { $taskInput.CopyTo($taskOutput) } finally { $taskOutput.Dispose() }
            } finally { $taskInput.Dispose() }
        }
    } finally { $taskArchive.Dispose() }
} finally { $taskStream.Dispose() }
try {
    $taskHash = (Get-FileHash -LiteralPath $taskTemporary -Algorithm SHA256).Hash.ToLowerInvariant()
    $taskSize = (Get-Item -LiteralPath $taskTemporary).Length
    if ($taskSize -gt 20MB -or $taskSize -le 0) { throw 'Release package must be between 1 byte and 20 MiB.' }
    if (Test-Path -LiteralPath $taskArchivePath) {
        if ((Get-FileHash -LiteralPath $taskArchivePath).Hash.ToLowerInvariant() -ne $taskHash) { throw 'This version already has a different package. Bump the application version; published package URLs are immutable.' }
    } else { [IO.File]::Move($taskTemporary, $taskArchivePath) }
} finally { if (Test-Path -LiteralPath $taskTemporary) { Remove-Item -LiteralPath $taskTemporary } }

$taskManifest = [ordered]@{ schema=1; version=$Version; url=($BaseUrl + '/packages/' + $Version + '.zip'); sha256=$taskHash; size=$taskSize; notes=$Notes }
$taskManifestJson = $taskManifest | ConvertTo-Json -Compress
$taskPayload = [Text.UTF8Encoding]::new($false).GetBytes($taskManifestJson)
if (-not $PSBoundParameters.ContainsKey('SigningKeyPath') -and -not [string]::IsNullOrWhiteSpace($env:UPDATE_SIGNING_KEY_XML)) {
    $taskPrivateBytes = [Text.Encoding]::UTF8.GetBytes($env:UPDATE_SIGNING_KEY_XML.Trim())
} else {
    $taskProtected = [IO.File]::ReadAllBytes($SigningKeyPath)
    $taskPrivateBytes = [Security.Cryptography.ProtectedData]::Unprotect($taskProtected, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
}
$taskRsa = [Security.Cryptography.RSACryptoServiceProvider]::new()
$taskRsa.PersistKeyInCsp = $false
try {
    $taskRsa.FromXmlString([Text.Encoding]::UTF8.GetString($taskPrivateBytes))
    if ($taskRsa.KeySize -lt 3072) { throw 'Use an RSA signing key of at least 3072 bits.' }
    $taskSigningPublic = $taskRsa.ExportParameters($false)
    Test-TaskCompiledTrust (Join-Path $BinDirectory 'Clip Downloader.exe') $taskSigningPublic
    Test-TaskCompiledTrust (Join-Path $BinDirectory 'Clip Downloader.Updater.exe') $taskSigningPublic
    $taskSignature = $taskRsa.SignData($taskPayload, [Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'))
} finally { $taskRsa.Dispose(); [Array]::Clear($taskPrivateBytes, 0, $taskPrivateBytes.Length) }
$taskEnvelope = [ordered]@{ payload=[Convert]::ToBase64String($taskPayload); signature=[Convert]::ToBase64String($taskSignature) }
$taskEnvelopeJson = $taskEnvelope | ConvertTo-Json -Compress
$taskEncoding = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'manifest.json'), $taskManifestJson, $taskEncoding)
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'latest.json'), $taskEnvelopeJson, $taskEncoding)
[IO.File]::WriteAllText(($taskArchivePath + '.sha256'), ($taskHash + '  ' + $Version + '.zip' + [Environment]::NewLine), $taskEncoding)
$taskPackageBase64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($taskArchivePath)) | ConvertTo-Json -Compress
$taskReplacements = @{ '__MANIFEST_JSON__'=$taskManifestJson; '__ENVELOPE_JSON__'=$taskEnvelopeJson; '__PACKAGE_BASE64_JSON__'=$taskPackageBase64 }
$taskWorker = [regex]::Replace([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'worker.template.mjs')), '__(?:MANIFEST_JSON|ENVELOPE_JSON|PACKAGE_BASE64_JSON)__', [Text.RegularExpressions.MatchEvaluator]{ param($taskMatch) $taskReplacements[$taskMatch.Value] })
$taskWorkerPath = Join-Path $OutputDirectory 'worker.generated.mjs'
[IO.File]::WriteAllText($taskWorkerPath, $taskWorker, $taskEncoding)
$taskMetadata = @{main_module='worker.mjs';compatibility_date='2025-02-01'} | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'worker.metadata.json'),$taskMetadata,$taskEncoding)

if ($Deploy) {
    if ($AccountId -notmatch '^[a-fA-F0-9]{32}$' -or $WorkerName -notmatch '^[a-z0-9][a-z0-9-]{0,62}$') { throw 'Invalid Cloudflare account or Worker name.' }
    $taskToken = $env:CLOUDFLARE_API_TOKEN
    if ([string]::IsNullOrWhiteSpace($taskToken)) { $taskToken = $env:CF_API_TOKEN }
    if ([string]::IsNullOrWhiteSpace($taskToken)) { throw 'Set a Workers Scripts Write token in CLOUDFLARE_API_TOKEN for this publisher process, or deploy the generated Worker through the connected Cloudflare tool.' }
    $taskToken = $taskToken.Trim()
    Add-Type -AssemblyName System.Net.Http
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $taskClient = [Net.Http.HttpClient]::new()
    $taskClient.Timeout = [TimeSpan]::FromSeconds(60)
    $taskClient.DefaultRequestHeaders.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $taskToken)
    try {
        $taskForm = [Net.Http.MultipartFormDataContent]::new()
        try {
            $taskForm.Add([Net.Http.StringContent]::new($taskMetadata, [Text.Encoding]::UTF8, 'application/json'), 'metadata')
            $taskForm.Add([Net.Http.StringContent]::new($taskWorker, [Text.Encoding]::UTF8, 'application/javascript+module'), 'worker.mjs', 'worker.mjs')
            $taskResponse = $taskClient.PutAsync(('https://api.cloudflare.com/client/v4/accounts/' + $AccountId + '/workers/scripts/' + $WorkerName), $taskForm).GetAwaiter().GetResult()
            try {
                if (-not $taskResponse.IsSuccessStatusCode) {
                    $taskErrBody = $taskResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                    if ($taskErrBody.Length -gt 400) { $taskErrBody = $taskErrBody.Substring(0, 400) }
                    throw ('Cloudflare deployment failed with HTTP ' + [int]$taskResponse.StatusCode + ': ' + $taskErrBody)
                }
            } finally { $taskResponse.Dispose() }
        } finally { $taskForm.Dispose() }
        $taskEnable = [Net.Http.StringContent]::new('{"enabled":true,"previews_enabled":false}', [Text.Encoding]::UTF8, 'application/json')
        try {
            $taskResponse = $taskClient.PostAsync(('https://api.cloudflare.com/client/v4/accounts/' + $AccountId + '/workers/scripts/' + $WorkerName + '/subdomain'),$taskEnable).GetAwaiter().GetResult()
            try {
                if (-not $taskResponse.IsSuccessStatusCode) {
                    $taskErrBody = $taskResponse.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                    if ($taskErrBody.Length -gt 400) { $taskErrBody = $taskErrBody.Substring(0, 400) }
                    throw ('Enabling the Worker URL failed with HTTP ' + [int]$taskResponse.StatusCode + ': ' + $taskErrBody)
                }
            } finally { $taskResponse.Dispose() }
        } finally { $taskEnable.Dispose() }
    } finally { $taskClient.Dispose(); $taskToken = $null }
}
[pscustomobject]@{Version=$Version;Package=$taskArchivePath;Bytes=$taskSize;SHA256=$taskHash;Envelope=(Join-Path $OutputDirectory 'latest.json');Worker=$taskWorkerPath;Feed=($BaseUrl+'/latest.json');Deployed=[bool]$Deploy}
