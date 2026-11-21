# Audit status after the 1.1.0 update work

The [15 November 2026 audit](AUDIT-2026-11-15.md) remains an unchanged record of the audited baseline. The following notes describe the current source separately.

| Finding | Current status |
| --- | --- |
| F1 — concurrent custom filenames | Addressed via atomic `.clip-reserve` filename reservation in `DownloaderEngine.cs`. |
| F2 — controls hidden on smaller screens | Addressed by clamping the window to the working area and using a scrollable form layout. The GUI checks cover smaller working areas. |
| F3 — stale installer after version bumps | Addressed by `release-version.txt`, matching app/helper version checks, and deriving the expected Setup filename and checksum from that version. The 1.1.0 installer was compiled with Inno Setup 6.7.4. |
| F4 — fixed Node path in existing integration tests | Addressed via portable `FindNode()` resolution and 15s fixture timeout in `LoopbackChecks.cs` and `UpdateNetworkChecks.cs`. |
| F5 — GUI smoke host/profile coupling | Addressed by running GUI checks in the compiled .NET Framework harness with injected test settings. Run the documented suite in Windows PowerShell 5.1. |

Version 1.1.0 also adds signed remote updates for the application itself. That feature is separate from the downloader's filename handling and the existing yt-dlp update path. Build, signature, package, Worker-route, GUI, and isolated updater checks do not establish that the remaining audit findings are fixed. The bootstrap installer remains unsigned for Windows Authenticode purposes.

## Version 1.5.0

All 5 findings (F1–F5) from `AUDIT-2026-11-15.md` are resolved. Version 1.5.0 also includes GitHub Actions CI/CD, Obfuscar release obfuscation, automatic old-version cleanup, 4x concurrent fragment downloads, a white-labeled runtime engine, and a unified UI across `MainForm`, `LicenseForm`, and `SitesForm`.
