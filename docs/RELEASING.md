# Publishing Clip Downloader app updates

Version 1.1.0 introduces signed remote updates for the Clip Downloader application itself. yt-dlp continues to use its separate upstream update path. Existing 1.0.0 copies need the 1.1.0 installer once to gain the app updater; after that, an available app update can be downloaded and installed from the app without reinstalling Setup. The original standalone installation can instead be bootstrapped once by closing it and running `clip-downloader/install.ps1`, which copies the current app and helper to its existing E: installation.

The stable feed is `https://autodownloader-updates.digital-world-9896a4.workers.dev/latest.json`. The dedicated Cloudflare Worker is `autodownloader-updates` in account `9896a4c0c345223437f41149b497c25e`. It serves only GET/HEAD requests for `/latest.json`, `/packages/<current-version>.zip`, and `/health`. There is no public publish or administration endpoint. Publishing replaces the current embedded release, so archive every generated release locally for audit and recovery.

## Build, check, and prepare

Run from the repository root in Windows PowerShell 5.1. Set `release-version.txt` to a new numeric three-part version, such as `1.1.1`, before building a changed release. The build gives the GUI and helper matching four-part assembly/file versions, such as `1.1.1.0`.

```powershell
.\clip-downloader\build.ps1
.\clip-downloader\checks\run-checks.ps1
.\cloudflare\checks\publish-checks.ps1
.\cloudflare\publish-release.ps1 -Notes 'Describe the changes users will receive.'
```

The publisher reads the built executable's file version. It requires a matching helper and checks that the signing key matches the public key compiled into both binaries. It creates an allowlisted ZIP, computes its SHA-256 and byte count, and signs the UTF-8 manifest with RSA PKCS#1 v1.5 and SHA-256. The envelope is `{ "payload": "<base64 manifest>", "signature": "<base64 signature>" }`. The signed manifest contains `schema` (1), `version`, HTTPS `url`, `sha256`, `size`, and `notes`.

Generated output is under `cloudflare/releases/<version>/`: the ZIP and checksum, `manifest.json`, signed `latest.json`, `worker.generated.mjs`, and `worker.metadata.json`. A repeated command with identical built file bytes produces the same ZIP. Changed bytes cannot overwrite an existing version's ZIP in that output directory; increment the version. Keep the normal release output directory rather than bypassing this check with a fresh directory.

The archive contains exactly these files:

- `Clip Downloader.exe`
- `Clip Downloader.exe.config`
- `app.ico`
- `Clip Downloader.Updater.exe`
- `Clip Downloader.Updater.exe.config`

Tools, user preferences, cookies, and downloaded media are excluded. Updates retain the installation directory and the separate preferences/download locations. The updater verifies the signed feed, package digest, size, archive paths, allowed files, and binary version before installation, waits for the app to close, replaces these files, and reopens the app. If file replacement fails, it attempts to restore replaced files and retains backups and diagnostic files in `%LocalAppData%\ClipDownloader\updates`.

## Signing key

The private RSA key is stored outside the repository at `%LocalAppData%\ClipDownloaderPublisher\signing-key.dpapi`, protected with Windows DPAPI for the current Windows account. The app contains only its public key. The private key is never included in the generated ZIP, feed, Worker, installer, or source repository. Do not print, upload, or commit it. Generation and publication must run from the Windows account that can decrypt it. Preserve a secured recovery copy with an explicit key backup process before changing accounts or machines; copying the DPAPI file alone to another account is insufficient.

An alternate existing protected key can be supplied with `-SigningKeyPath`, but it must match the public key already installed in recipients' apps. Generating a replacement key does not make it trusted by existing clients; a key rotation requires a deliberately designed trust migration.

## Deploy the prepared Worker

Use the connected Cloudflare tool to upload `worker.generated.mjs` as the ES module named `worker.mjs`, using `worker.metadata.json` as deployment metadata, to the dedicated Worker above. Enable its workers.dev URL. Upload only the generated public files. Other Workers do not need changes. No Wrangler project or separate Cloudflare configuration file is required.

For unattended publishing from this Windows account, the script also supports an explicit `-Deploy` switch using a scoped Cloudflare Workers Scripts Write token already available in that process as `CLOUDFLARE_API_TOKEN` (or `CF_API_TOKEN`):

```powershell
.\cloudflare\publish-release.ps1 -Notes 'Describe this release.' -Deploy
```

Keep the token in a secret store or the calling process environment. Do not put it in source, command-line arguments, screenshots, or release artifacts. A normal publisher invocation only prepares files; a Git push does not deploy an update. No GitHub Action or automatic deployment is configured.

After deployment, read `/health` and `/latest.json`, verify the live envelope against the compiled public key, fetch the package, and confirm its SHA-256 and size match the signed manifest. Test the actual update with an isolated older copy, including app restart and preservation of settings and tools, before announcing the release. The bootstrap installer can be rebuilt separately:

```powershell
.\clip-downloader\make-installer.ps1 -SkipBuild -CompilerPath 'C:\path\to\ISCC.exe'
```

Its name is `clip-downloader/dist/ClipDownloaderSetup-<version>.exe` with an adjacent SHA-256 file. The installer includes both the GUI and helper and downloads the locked dependencies. The release signature authenticates the in-app package; it is separate from Windows Authenticode, and the bootstrap executable remains unsigned unless a separate code-signing process is used.
