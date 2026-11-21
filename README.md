# AutoDownloader / Clip Downloader

A Windows desktop interface for yt-dlp: paste a video link, choose quality, optionally set a file name, and download without terminal commands.

## Download

[Download the Windows installer](downloads/ClipDownloaderSetup-1.4.0.exe) (about 2.1 MiB). The installer is unsigned. Setup needs internet access to fetch pinned, SHA-256-verified private copies of yt-dlp, FFmpeg and Node.js.

Supported: 64-bit Windows 10 build 19041+ and Windows 11, with .NET Framework 4.8. New installations save under the user's Downloads folder. The destination can be changed in the app. Uninstalling preserves downloaded videos and user preferences.

## Features

- Best available, 1080p or 720p video quality.
- All, Instagram, YouTube, and TikTok tabs keep separate link and filename drafts while the app is open.
- Five independently saved, selectable download folders with customizable names.
- Quality and slot names sync across devices using the same license; folder paths remain on each device.
- License activation with an online check each time the app opens.
- Optional custom filenames with automatic extensions and sequential collision numbering.
- Optional whole-playlist downloads, progress, cancellation and an Open folder button.
- Automatic yt-dlp updates when idle, with a persistent off switch.
- Signed application updates for new Clip Downloader features, with a separate **Auto-update app** switch and **Check app updates** control.
- Searchable supported-site list from the installed yt-dlp.

Version 1.0.0 users need the 1.1.0 installer once to enable application updates. Later published app releases can then be applied from Clip Downloader without running Setup again. App updates retain tools, preferences, and downloaded videos, and restart the app when ready.

Starting with 1.2.0, each user needs a valid license key and internet access on launch. The administrator creates and manages keys using the [license portal](https://autodownloader-license.digital-world-9896a4.workers.dev/). A license records the latest IP and an opaque device identifier for each activated device. See [licensing service documentation](licensing/README.md).

## Build and check

From the repository root in Windows PowerShell:

```powershell
.\clip-downloader\build.ps1
.\clip-downloader\checks\run-checks.ps1 -Network
.\cloudflare\checks\publish-checks.ps1
```

The build uses the Windows .NET Framework C# compiler. Existing integration tests currently require Node.js at `C:\Program Files\nodejs\node.exe` and a usable yt-dlp installation. The included `checks/fixture.mp4` is a synthetic local test fixture, not a user download. Tests use loopback media and isolated app-update fixtures; they do not change the installed user app.

To rebuild Setup, install Inno Setup 6.7.4 or later and pass its compiler location:

```powershell
.\clip-downloader\make-installer.ps1 -CompilerPath 'C:\Program Files (x86)\Inno Setup 6\ISCC.exe'
```

Future app releases require a version bump, build, checks, signing, and deployment of the generated release Worker to Cloudflare. A plain GitHub push does not compile or deploy an update; no automatic CI publishing is configured. See [release publishing](docs/RELEASING.md) for the exact commands and signing-key handling.

See [application documentation](clip-downloader/README.md), [installer documentation](clip-downloader/installer/README.md), and [third-party notices](clip-downloader/installer/THIRD-PARTY-NOTICES.txt).

## Audit status

The baseline audit found a reproducible collision between concurrent app instances using the same custom filename. **Do not run concurrent downloads with the same custom filename until this is fixed.** This release retains that warning; the collision is not fixed. The dated [full audit report](docs/AUDIT-2026-11-15.md) records the original findings and validation limits. The compact/scrollable window layout, version-derived installer output, and isolated .NET Framework GUI checks address F2, F3, and F5 in the current source; see [current audit status](docs/AUDIT-STATUS.md).

## Repository contents

Source, tests, installer scripts, locked dependency metadata, documentation, a synthetic test fixture, and the distributable installer. Personal settings, PC health reports, downloaded videos, logs, caches, build-tool downloads and generated test binaries are excluded.
