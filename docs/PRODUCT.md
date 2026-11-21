# Clip Downloader

## Platform
Native Windows desktop utility, distributable with a per-user Windows installer.

## Purpose
Download a pasted video link using yt-dlp, without terminal commands. Automatically update yt-dlp, and browse/search its full installed site list from the same window. Use the selected download folder, preserving the original user's E: folder.

## Confirmed context
The user installed yt-dlp with WinGet. Their permanent download directory is `E:\Download D-DRIVE\Clips`. FFmpeg is installed at `C:\ffmpeg\ffmpegFolder\bin`. The user requested a simple app and delegated implementation.

## Implementation choices
C# with Windows Forms and the existing .NET Framework, avoiding an additional runtime installation or a browser server. One link at a time, optional whole-playlist selection, best/1080p/720p quality, progress and cancellation, an Open folder button. Native controls and keyboard navigation.

Automatic yt-dlp updates are enabled by default at the user's request. Check at startup and every six hours while open; update private installations directly or use WinGet for managed installations when idle. A persistent checkbox disables installation. Wait for an active download to finish; never interrupt it. Persist a six-hour retry cooldown per release to avoid repeated attempts. Manual checks/updates remain available. Keep preferences in the user's LocalAppData folder.

Supported sites uses every named extractor reported by the installed yt-dlp, merged with its human-readable descriptions. Search locally, preserve known-broken indicators and explain that listed sites can still fail. A separate owned window lets users browse while a download continues. Reload after updating yt-dlp.

An optional filename box lets the user name the next download. Blank keeps the original title. Treat entered names as literal Windows filenames, add the final video extension automatically, reject invalid/path-like names before downloading, preserve existing files by numbering collisions, and give playlist videos distinct names.

The installer supports Windows 10 build 19041+/Windows 11 x64 with .NET 4.8. Install for the current user without admin rights. Download pinned hash-checked dependencies directly during setup, under private tools folders. Include shortcuts and an uninstaller. New computers use their Windows Downloads folder, with an in-app destination chooser; migrate the exact legacy E: installation without placing personal preferences into the shared installer. Uninstall removes program files and preserves downloaded videos and profile preferences.
