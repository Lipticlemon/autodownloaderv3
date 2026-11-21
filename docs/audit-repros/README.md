# Audit reproduction tools

These files reproduce the audited baseline's failures. They are not fixes or normal application checks. The two MP4 files are synthetic test inputs, not user downloads.

Windows prerequisites: .NET Framework 4.8 C# compiler, yt-dlp, Node.js at the currently hardcoded `C:\Program Files\nodejs\node.exe` path, and FFmpeg discoverable by the engine. Run from a writable copy because the concurrency reproduction creates output subfolders beside its executable.

Compile `ConcurrentNameRepro.cs` together with the application `DownloaderEngine.cs`, `AppPaths.cs`, and `AppSettings.cs`, referencing `System.Web.Extensions.dll`. Place the resulting executable beside `concurrent-server.js`, `first.mp4` and `second.mp4`. Run it and compare every completed file hash with the two source hashes. The harness uses loopback only and stops its server afterward. It prints failures but catches per-job exceptions, so inspect output/hashes rather than using its exit code as a passing regression result.

Compile `UiAuditHarness.cs` with all application C# sources, `/main:UiAuditHarness`, and references to Windows.Forms, Drawing and Web.Extensions. Running without arguments uses the 96-DPI probe; an argument such as `dpi` uses the current per-monitor DPI. It creates an off-screen owned form with a fake backend and no settings file; it does not change the system display configuration.

See the parent audit report for exact findings, source commit and observed output.