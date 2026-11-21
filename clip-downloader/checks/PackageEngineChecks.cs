using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using ClipDownloader;

internal static class PackageEngineChecks
{
    private static int Main(string[] args)
    {
        Process server = null;
        try
        {
            // Run this separately compiled harness from the installed app folder.
            // Clear only this child process's PATH; never alter user/system PATH.
            Environment.SetEnvironmentVariable("PATH", String.Empty, EnvironmentVariableTarget.Process);
            string app = AppDomain.CurrentDomain.BaseDirectory;
            DownloaderEngine engine = new DownloaderEngine();
            Assert(PathEquals(engine.FindYtDlp(), Path.Combine(app, @"tools\yt-dlp\yt-dlp.exe")), "The package did not select its private yt-dlp.");
            Assert(PathEquals(engine.FindFfmpeg(), Path.Combine(app, @"tools\ffmpeg\bin\ffmpeg.exe")), "The package did not select its private FFmpeg.");
            Assert(PathEquals(engine.FindNode(), Path.Combine(app, @"tools\node\node.exe")), "The package did not select its private Node.js.");
            Console.WriteLine("PASS package resolves only its private yt-dlp, FFmpeg and Node with process PATH cleared.");
            string version = engine.GetVersionAsync(CancellationToken.None).GetAwaiter().GetResult();
            Console.WriteLine("PASS private yt-dlp version: " + version);
            Console.WriteLine("PASS private FFmpeg: " + RunVersion(engine.FindFfmpeg(), "-version"));
            Console.WriteLine("PASS private Node.js: " + RunVersion(engine.FindNode(), "--version"));
            if (args.Length == 3)
            {
                string fixture = Path.GetFullPath(args[0]);
                string script = Path.GetFullPath(args[1]);
                string output = Path.Combine(Path.GetFullPath(args[2]), "package-" + Guid.NewGuid().ToString("N"));
                Assert(File.Exists(fixture) && File.Exists(script), "Local package fixtures were missing.");
                server = Process.Start(new ProcessStartInfo(engine.FindNode(), DownloaderEngine.QuoteArgument(script) + " " + DownloaderEngine.QuoteArgument(fixture)) {
                    UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
                });
                string address = server.StandardOutput.ReadLine();
                Uri parsed;
                Assert(Uri.TryCreate(address, UriKind.Absolute, out parsed) && parsed.Host == "127.0.0.1", "The package fixture server did not start on loopback.");
                DownloadProgress completed = null;
                using (CancellationTokenSource timeout = new CancellationTokenSource(30000))
                    engine.DownloadAsync(new DownloadRequest { Url = address + "/fixture.mp4", Folder = output, FileName = "Portable test", Quality = "Best" }, new ImmediateProgress(delegate(DownloadProgress p) { if (p.Stage == "Completed") completed = p; }), timeout.Token).GetAwaiter().GetResult();
                Assert(completed != null && File.Exists(completed.OutputPath) && new FileInfo(completed.OutputPath).Length == new FileInfo(fixture).Length, "The private-tool package did not save the local test video correctly.");
                Assert(Path.GetFileName(completed.OutputPath) == "Portable test.mp4", "The private-tool package changed the custom filename.");
                Console.WriteLine("PASS actual local package download with private tools and no process PATH: " + completed.OutputPath);
            }
            else Assert(args.Length == 0, "Provide either no arguments or fixture MP4, loopback server JS, and output folder.");
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine("FAIL " + ex); return 1; }
        finally
        {
            if (server != null) { try { if (!server.HasExited) server.Kill(); server.WaitForExit(5000); } catch (InvalidOperationException) { } server.Dispose(); }
        }
    }

    private static string RunVersion(string executable, string arguments)
    {
        using (Process child = Process.Start(new ProcessStartInfo(executable, arguments) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true }))
        {
            string output = child.StandardOutput.ReadToEnd();
            string error = child.StandardError.ReadToEnd();
            Assert(child.WaitForExit(20000) && child.ExitCode == 0, "Private executable could not run: " + executable + " " + error);
            return output.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0];
        }
    }

    private static bool PathEquals(string left, string right) { return left != null && String.Equals(Path.GetFullPath(left), Path.GetFullPath(right), StringComparison.OrdinalIgnoreCase); }
    private static void Assert(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
    private sealed class ImmediateProgress : IProgress<DownloadProgress>
    {
        private readonly Action<DownloadProgress> report;
        public ImmediateProgress(Action<DownloadProgress> report) { this.report = report; }
        public void Report(DownloadProgress update) { report(update); }
    }
}
