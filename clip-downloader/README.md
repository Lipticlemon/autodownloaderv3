# Clip Downloader

A small Windows app for yt-dlp. Paste a video link and select **Download video**. New installations use the computer's Downloads folder, in a `Clip Downloader` subfolder. Select **Change** beside the destination to choose another folder. The original installation keeps its existing E: destination.

- Best available quality, or a 1080p / 720p limit.
- Use All for any supported website, or select Instagram, YouTube, or TikTok for links from that service. Link and filename drafts are kept separately while the app is open.
- Five independently saved destination slots. Select a slot, choose Rename to give it a name, and choose Change to set its folder; an existing destination becomes slot 1.
- Quality and slot names sync through the license; folder paths stay on each computer. Changes made while the server is unavailable remain local and retry automatically.
- Enter a license key on first launch. Every launch checks it online, so internet access is required. A revoked license displays the owner's message.
- Optional **File name**: leave blank for the original title, or type your own name. The extension is added automatically. Existing custom names get a number instead of being overwritten; whole playlists add an index and video ID to each name.
- Downloads one video unless **Whole playlist** is selected.
- Shows download progress, supports cancellation, and opens the download folder.
- Checks the official yt-dlp release on startup, every six hours while open, and on **Check for updates**.
- **Auto-update yt-dlp** is on by default. Available updates run when the app is idle; an active download finishes first. The installer has a private copy of yt-dlp; existing WinGet installations continue using WinGet. Turn the checkbox off for manual updates. The same release is attempted automatically at most once per six hours. Preferences are saved in `%LocalAppData%\ClipDownloader\settings.json`.
- **Auto-update app** separately controls signed updates to Clip Downloader itself. The app checks at startup and every six hours; an active download or tool update finishes first. Applying an app update downloads and verifies the package, closes the app, and reopens the new version. Turn this checkbox off to install manually using **Check app updates**, then **Install app update**. App updates retain tools, preferences, and downloaded videos.
- **Supported sites** opens a searchable full list from the installed yt-dlp. It includes extractor variants, generic support and known-broken markers. The list reloads after an update. Listing a site does not guarantee every video will work.
- The shareable Windows installer prepares private copies of yt-dlp, FFmpeg and Node.js. Existing installations can still use their installed tools. No terminal commands or Python installation are needed.

## Build

Run `build.ps1` with Windows PowerShell. The GUI, update helper, their configs, and icon are in `bin`. `release-version.txt` is the shared version source.
Close the existing standalone app, then run `install.ps1` to copy all five application files to drive E: and create Desktop and Start menu shortcuts. This is also its one-time bootstrap upgrade to enable remote app updates.

## Shareable installer

`dist/ClipDownloaderSetup-1.4.0.exe` installs on 64-bit Windows 10 (build 19041 or later) and Windows 11, with .NET Framework 4.8. Setup runs for the current user and downloads pinned, SHA-256-checked dependencies directly from their providers, so internet access is needed during installation. Start menu and optional Desktop shortcuts are included. Uninstall through Windows Apps; downloaded videos and per-user preferences are retained.

Version 1.0.0 recipients need this installer once to add the app update helper and trusted feed. Later signed releases can be installed from the app without Setup. A release is available only after its version is bumped, source is built and checked, package is signed, and generated Worker is deployed to Cloudflare. Pushing source to GitHub does not build or deploy it; no automatic CI publishing is configured. See [release publishing](../docs/RELEASING.md).

Rebuild with `make-installer.ps1`. See `installer/README.md` and the locked dependency metadata for build details. The installer is unsigned.

## Verification

Run `checks/run-checks.ps1 -Network` to compile and check argument handling, installed-site-list completeness, a real loopback MP4 download, cancellation, update-network deadlines/errors, preference persistence, automatic-update sequencing, site search, signed app-package validation, and isolated updater replacement/recovery. The tests use synthetic app copies and do not update the installed user app or download public-site media. `-Network` adds the read-only official latest-release check.

Run `../cloudflare/checks/publish-checks.ps1` in Windows PowerShell 5.1 to check package allowlisting, release signatures and compiled trust keys, immutable version output, and the generated Worker's feed/package/health routes. These checks use a temporary test key and synthetic binaries and do not deploy a release.

## Notes

The original standalone app is installed at `E:\Apps\Clip Downloader`; the shareable installer's default is `%LocalAppData%\Programs\Clip Downloader`. Network access is required for video sites and update checks. Some sites require sign-in or impose download restrictions; these errors appear under **Show details**. The app does not read browser cookies or passwords. Its selected download destination takes precedence over yt-dlp's command-line user config.

**Avoid concurrent app instances downloading to the same custom filename.** The baseline audit's P1 collision remains unresolved; an app update does not fix that existing downloader behavior. See the [baseline audit](../docs/AUDIT-2026-11-15.md) and [current status](../docs/AUDIT-STATUS.md).
