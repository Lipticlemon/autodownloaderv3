using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using ClipDownloader;

internal static class LoopbackChecks
{
    private static int Main(string[] args)
    {
        Process server = null;
        try
        {
            string checks = AppDomain.CurrentDomain.BaseDirectory;
            string source = Path.Combine(checks, "fixture.mp4");
            string run = Path.Combine(checks, "runs", Guid.NewGuid().ToString("N"));
            string destination = Path.Combine(run, "test-output");
            string slowDestination = Path.Combine(run, "cancel-output");
            if (!File.Exists(source)) throw new InvalidOperationException("Generate the local fixture.mp4 first.");
            string node = new DownloaderEngine().FindNode() ?? "node.exe";
            server = Process.Start(new ProcessStartInfo(node,
                DownloaderEngine.QuoteArgument(Path.Combine(checks, "loopback-server.js")) + " " + DownloaderEngine.QuoteArgument(source))
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
            string serverUrl = server.StandardOutput.ReadLine();
            Uri parsed;
            Assert(Uri.TryCreate(serverUrl, UriKind.Absolute, out parsed) && parsed.Host == "127.0.0.1", "Local server did not start.");
            DownloaderEngine engine = new DownloaderEngine();
            DownloadProgress last = null;
            bool sawProgress = false;
            using (CancellationTokenSource deadline = new CancellationTokenSource(30000))
            {
                engine.DownloadAsync(new DownloadRequest { Url = serverUrl + "/fixture.mp4", Folder = destination, Quality = "Best" },
                    new ImmediateProgress(delegate(DownloadProgress update) {
                        last = update;
                        if (update.Stage == "Downloading") sawProgress = true;
                    }), deadline.Token).GetAwaiter().GetResult();
            }
            Assert(last != null && last.Stage == "Completed" && last.Percent == 100, "Download never reported successful completion.");
            Assert(sawProgress, "No download progress was reported.");
            Assert(File.Exists(last.OutputPath), "Final reported video does not exist.");
            long bytes = new FileInfo(last.OutputPath).Length;
            Assert(bytes == new FileInfo(source).Length, "Saved MP4 bytes differ from the fixture.");
            Assert(Path.GetDirectoryName(last.OutputPath).Equals(destination, StringComparison.OrdinalIgnoreCase), "Download went to the wrong folder.");
            Console.WriteLine("PASS real loopback download: " + bytes + " bytes; progress received; completion=100%; final=" + last.OutputPath);

            bool cancellationObserved = false;
            bool canceledAfterProgress = false;
            long callbackMilliseconds = -1;
            Stopwatch cancelWait = new Stopwatch();
            using (CancellationTokenSource cancellation = new CancellationTokenSource(20000))
            {
                try
                {
                    engine.DownloadAsync(new DownloadRequest { Url = serverUrl + "/slow.mp4", Folder = slowDestination, Quality = "Best" },
                        new ImmediateProgress(delegate(DownloadProgress update) {
                            if (!canceledAfterProgress && update.Stage == "Downloading" && update.Percent.HasValue && update.Percent > 0) {
                                canceledAfterProgress = true;
                                Stopwatch callback = Stopwatch.StartNew();
                                cancellation.Cancel();
                                callbackMilliseconds = callback.ElapsedMilliseconds;
                                cancelWait.Start();
                            }
                        }), cancellation.Token).GetAwaiter().GetResult();
                }
                catch (OperationCanceledException) { cancellationObserved = true; }
            }
            Assert(cancellationObserved && canceledAfterProgress, "Slow download did not cancel after progress.");
            Assert(callbackMilliseconds < 500, "Cancel callback blocked the calling thread.");
            Assert(cancelWait.ElapsedMilliseconds < 10000, "Downloader did not stop promptly after cancellation.");
            Assert(Directory.GetFiles(slowDestination, "*.mp4").Length == 0, "Canceled download left a completed video.");
            Console.WriteLine("PASS active-download cancellation: callback=" + callbackMilliseconds + "ms; stopped=" + cancelWait.ElapsedMilliseconds + "ms; no completed MP4.");

            int saved = 0;
            using (CancellationTokenSource deadline = new CancellationTokenSource(30000)) {
                engine.DownloadAsync(new DownloadRequest { Url = serverUrl + "/playlist.html", Folder = Path.Combine(run, "single-from-playlist"), Quality = "Best", Playlist = false },
                    new ImmediateProgress(delegate(DownloadProgress update) { if (update.Stage == "Saved") saved++; }), deadline.Token).GetAwaiter().GetResult();
            }
            Assert(saved == 1, "Unchecked Whole playlist saved " + saved + " videos instead of one.");
            Console.WriteLine("PASS unchecked Whole playlist limits a multi-video page to one saved video.");
            saved = 0;
            using (CancellationTokenSource deadline = new CancellationTokenSource(30000)) {
                engine.DownloadAsync(new DownloadRequest { Url = serverUrl + "/playlist.html", Folder = Path.Combine(run, "whole-playlist"), Quality = "Best", Playlist = true },
                    new ImmediateProgress(delegate(DownloadProgress update) { if (update.Stage == "Saved") saved++; }), deadline.Token).GetAwaiter().GetResult();
            }
            Assert(saved == 2, "Checked Whole playlist saved " + saved + " videos instead of two.");
            Console.WriteLine("PASS checked Whole playlist saves both videos from the same multi-video page.");

            string namedFolder = Path.Combine(run, "custom-name");
            string requestedName = "Caf\u00e9 100% %(title)s";
            DownloadProgress customResult = DownloadNamed(engine, serverUrl + "/fixture.mp4", namedFolder, requestedName + ".mp4", false);
            string expectedFirst = Path.Combine(namedFolder, requestedName + ".mp4");
            Assert(customResult.OutputPath == expectedFirst && File.Exists(expectedFirst), "Custom Unicode/literal-percent filename did not save exactly as requested: " + customResult.OutputPath);
            byte[] firstBytes = File.ReadAllBytes(expectedFirst);
            DownloadProgress collisionResult = DownloadNamed(engine, serverUrl + "/fixture.mp4", namedFolder, requestedName, false);
            Assert(collisionResult.OutputPath == Path.Combine(namedFolder, requestedName + " (2).mp4"), "Existing custom name was not numbered safely.");
            Assert(System.Linq.Enumerable.SequenceEqual(firstBytes, File.ReadAllBytes(expectedFirst)), "A custom-name collision modified the existing video.");
            string partial = Path.Combine(namedFolder, requestedName + " (3).f137.mp4.part");
            File.WriteAllText(partial, "existing partial from another video");
            DownloadProgress partialResult = DownloadNamed(engine, serverUrl + "/fixture.mp4", namedFolder, requestedName, false);
            Assert(partialResult.OutputPath == Path.Combine(namedFolder, requestedName + " (4).mp4"), "An existing partial file was not treated as a name collision.");
            Assert(File.ReadAllText(partial) == "existing partial from another video", "Another video's partial file was modified.");
            Console.WriteLine("PASS literal custom name, Unicode, percent-template text, automatic extension, safe existing-file numbering and partial-file preservation.");

            string customPlaylist = Path.Combine(run, "custom-playlist");
            DownloadNamed(engine, serverUrl + "/playlist.html", customPlaylist, "My clips", true);
            string[] customPlaylistFiles = Directory.GetFiles(customPlaylist, "*.mp4");
            Assert(customPlaylistFiles.Length == 2, "Custom playlist did not save two distinct videos.");
            Assert(System.Linq.Enumerable.Any(customPlaylistFiles, x => Path.GetFileName(x).StartsWith("My clips - 001 [")), "First custom playlist file did not include its index and ID.");
            Assert(System.Linq.Enumerable.Any(customPlaylistFiles, x => Path.GetFileName(x).StartsWith("My clips - 002 [")), "Second custom playlist file did not include its index and ID.");
            Console.WriteLine("PASS custom playlist saves distinct numbered filenames with video IDs.");
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("FAIL " + ex);
            return 1;
        }
        finally
        {
            if (server != null) {
                try { if (!server.HasExited) server.Kill(); server.WaitForExit(5000); }
                catch (InvalidOperationException) { }
                server.Dispose();
            }
        }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static DownloadProgress DownloadNamed(DownloaderEngine engine, string url, string folder, string fileName, bool playlist)
    {
        DownloadProgress last = null;
        using (CancellationTokenSource deadline = new CancellationTokenSource(30000))
        {
            engine.DownloadAsync(new DownloadRequest { Url = url, Folder = folder, FileName = fileName, Quality = "Best", Playlist = playlist },
                new ImmediateProgress(delegate(DownloadProgress value) { last = value; }), deadline.Token).GetAwaiter().GetResult();
        }
        Assert(last != null && last.Stage == "Completed" && File.Exists(last.OutputPath), "Custom download did not complete.");
        return last;
    }

    private sealed class ImmediateProgress : IProgress<DownloadProgress>
    {
        private readonly Action<DownloadProgress> receive;
        public ImmediateProgress(Action<DownloadProgress> receive) { this.receive = receive; }
        public void Report(DownloadProgress update) { receive(update); }
    }
}
