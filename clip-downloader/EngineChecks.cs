using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace ClipDownloader
{
    internal static class EngineChecks
    {
        private static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            if (args.Length > 0 && args[0] == "--echo-arguments")
            {
                Console.WriteLine(new JavaScriptSerializer().Serialize(args.Skip(1).ToArray()));
                return 0;
            }
            try
            {
                CheckArgumentRoundTrip();
                CheckValidation();
                CheckDownloadOptions();
                CheckCustomFileNames();
                CheckPrivateToolDiscovery();
                DownloaderEngine engine = new DownloaderEngine();
                Assert(engine.FindYtDlp() != null, "Installed yt-dlp was not found.");
                string version = engine.GetVersionAsync(CancellationToken.None).GetAwaiter().GetResult();
                Console.WriteLine("PASS installed version: " + version);
                CancellationTokenSource canceled = new CancellationTokenSource(); canceled.Cancel();
                bool cancellationObserved = false;
                try { engine.GetVersionAsync(canceled.Token).GetAwaiter().GetResult(); }
                catch (OperationCanceledException) { cancellationObserved = true; }
                Assert(cancellationObserved, "Cancellation was not honored.");
                Console.WriteLine("PASS cancellation before process start");
                CheckSiteList(engine);
                CheckUpdateCancellation(engine);
                Assert(DownloaderEngine.IsWingetNoUpgradeCode(unchecked((int)0x8A15002B)), "Localized no-upgrade code not recognized.");
                Assert(!DownloaderEngine.IsWingetNoUpgradeCode(unchecked((int)0x8A150008)), "Download failure was mistaken for no update.");
                Console.WriteLine("PASS update exit-code classification independent of output language");
                if (args.Contains("--network"))
                {
                    UpdateInfo update = engine.CheckUpdatesAsync(CancellationToken.None).GetAwaiter().GetResult();
                    Assert(!String.IsNullOrWhiteSpace(update.LatestVersion), "Latest version was missing.");
                    Console.WriteLine("PASS official update check: installed=" + update.InstalledVersion + "; latest=" + update.LatestVersion + "; available=" + update.UpdateAvailable);
                }
                Console.WriteLine("All requested engine checks passed. No video downloaded; no update installed.");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("FAIL: " + ex.ToString());
                return 1;
            }
        }

        private static void CheckPrivateToolDiscovery()
        {
            System.Reflection.MethodInfo locate = typeof(DownloaderEngine).GetMethod("FindToolExecutable", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
            Assert(locate != null, "Private installer tool discovery is missing.");
            string sandbox = Path.Combine(Path.GetTempPath(), "clip-tool-checks-" + Guid.NewGuid().ToString("N"));
            foreach (string tool in new string[] { "yt-dlp.exe", "ffmpeg.exe", "node.exe" })
            {
                string app = Path.Combine(sandbox, tool.Replace(".", "_"), "app");
                string relative = tool == "yt-dlp.exe" ? @"tools\yt-dlp\yt-dlp.exe" : tool == "ffmpeg.exe" ? @"tools\ffmpeg\bin\ffmpeg.exe" : @"tools\node\node.exe";
                string bundled = Path.Combine(app, relative);
                string flat = Path.Combine(app, tool);
                string fallback = Path.Combine(sandbox, "external", tool);
                Directory.CreateDirectory(Path.GetDirectoryName(bundled));
                Directory.CreateDirectory(Path.GetDirectoryName(fallback));
                File.WriteAllText(bundled, "private marker");
                File.WriteAllText(flat, "flat marker");
                File.WriteAllText(fallback, "external marker");
                Func<string> discover = delegate { return (string)locate.Invoke(null, new object[] { app, tool, new string[] { fallback } }); };
                Assert(discover() == bundled, "The private installer tool lost priority: " + tool);
                File.Delete(bundled);
                Assert(discover() == flat, "Flat app-local fallback lost priority: " + tool);
                File.Delete(flat);
                Assert(discover() == fallback, "Installed fallback was not found: " + tool);
                File.Delete(fallback);
            }
            Assert(!DownloaderEngine.IsManagedByWinget(@"C:\custom\WinGet\Packages\ClipDownloader\tools\yt-dlp\yt-dlp.exe", @"C:\custom\WinGet\Packages\ClipDownloader"), "Private downloader was mistaken for a WinGet-managed installation.");
            Assert(DownloaderEngine.IsManagedByWinget(@"C:\Users\someone\AppData\Local\Microsoft\WinGet\Links\yt-dlp.exe", sandbox), "WinGet link was not recognized.");
            Assert(DownloaderEngine.IsManagedByWinget(@"C:\Program Files\WinGet\Packages\yt-dlp.yt-dlp_x\yt-dlp.exe", sandbox), "WinGet machine package was not recognized.");
            Assert(!DownloaderEngine.IsManagedByWinget(@"C:\Downloads\WinGet\yt-dlp.exe", sandbox), "A standalone copy was mistaken for a managed package.");
            Console.WriteLine("PASS private installer tool priority over flat and external tools (yt-dlp, FFmpeg, Node).");
        }

        private static void CheckArgumentRoundTrip()
        {
            string[] expected = new string[] { "", "plain", @"E:\Download D-DRIVE\Clips\", "https://example.invalid/watch?v=test&list=a;b", "embedded\"quotes", @"slashes\\before\" + "\"quote", "--exec anything", "caf\u00e9 video" };
            string arguments = DownloaderEngine.QuoteArgument("--echo-arguments") + " " + String.Join(" ", expected.Select(DownloaderEngine.QuoteArgument));
            using (Process child = Process.Start(new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName, arguments) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8 }))
            {
                string output = child.StandardOutput.ReadToEnd(); child.WaitForExit();
                string[] actual = new JavaScriptSerializer().Deserialize<string[]>(output);
                Assert(child.ExitCode == 0 && expected.SequenceEqual(actual), "Windows argument quoting changed an argument.");
            }
            Console.WriteLine("PASS argument round trip: spaces, quotes, backslashes, URL punctuation, leading dashes, Unicode");
        }

        private static void CheckValidation()
        {
            DownloaderEngine engine = new DownloaderEngine();
            foreach (string url in new string[] { "", "file:///C:/Windows/win.ini", "--exec explorer.exe", "https://user:secret@example.invalid/video", "https://example.invalid/video\n--exec nope" })
            {
                bool rejected = false;
                try { engine.DownloadAsync(new DownloadRequest { Url = url, Folder = @"Z:\does-not-exist" }, null, CancellationToken.None).GetAwaiter().GetResult(); }
                catch (ArgumentException) { rejected = true; }
                Assert(rejected, "Unsafe or invalid URL was accepted: " + url);
            }
            Console.WriteLine("PASS unsafe/invalid URL rejection before file or process operations");
        }

        private static void CheckDownloadOptions()
        {
            List<string> args = DownloaderEngine.BuildDownloadArguments(new DownloadRequest { Quality = "1080p", Playlist = false }, "https://example.invalid/video", @"E:\Download D-DRIVE\Clips", @"C:\ffmpeg\bin\ffmpeg.exe", @"C:\Program Files\nodejs\node.exe");
            Assert(args.Contains("--no-simulate") && args.Contains("--no-playlist"), "Download behavior differs from explicit single-video mode.");
            Assert(args.Contains("bv*[height<=1080]+ba/b[height<=1080]"), "1080p cap was not applied.");
            Assert(args[args.Count - 2] == "--" && args[args.Count - 1] == "https://example.invalid/video", "User link was not separated from options.");
            Assert(args.Contains("--remux-video") && !args.Contains("--recode-video"), "Unexpected video re-encoding.");
            Assert(!args.Contains("--remote-components"), "Unexpected external script download permission.");
            Console.WriteLine("PASS single-video, quality cap, URL separation, MP4 remux, no remote script flags");
        }

        private static void CheckSiteList(DownloaderEngine engine)
        {
            string[] sites = engine.ListSupportedSitesAsync(CancellationToken.None).GetAwaiter().GetResult();
            Assert(sites.Length > 1000, "Supported-site list is incomplete or truncated.");
            Assert(sites.Any(x => x.StartsWith("youtube", StringComparison.OrdinalIgnoreCase)), "YouTube missing from supported sites.");
            Assert(sites.Any(x => x.StartsWith("generic:", StringComparison.OrdinalIgnoreCase)), "Generic downloader missing from supported sites.");
            Assert(sites.Any(x => x.Contains("CURRENTLY BROKEN")), "Known unavailable extractor markers were discarded.");
            Assert(sites.Length == sites.Distinct(StringComparer.OrdinalIgnoreCase).Count(), "Duplicate site list entries.");
            using (Process child = Process.Start(new ProcessStartInfo(engine.FindYtDlp(), "--ignore-config --encoding utf-8 --list-extractors") {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, StandardOutputEncoding = Encoding.UTF8
            }))
            {
                string[] names = child.StandardOutput.ReadToEnd().Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                child.WaitForExit();
                Assert(child.ExitCode == 0, "Independent extractor enumeration failed.");
                foreach (string name in names.Distinct(StringComparer.OrdinalIgnoreCase)) {
                    string key = name.Replace(" (CURRENTLY BROKEN)", "");
                    Assert(sites.Any(x => x.Equals(name, StringComparison.OrdinalIgnoreCase) || x.StartsWith(key + ": ", StringComparison.OrdinalIgnoreCase)), "Extractor missing: " + name);
                }
            }
            Console.WriteLine("PASS complete supported-site list: " + sites.Length + " unique entries; all installed extractor names represented.");
        }

        private static void CheckCustomFileNames()
        {
            System.Reflection.MethodInfo normalize = typeof(DownloaderEngine).GetMethod("NormalizeFileName");
            Assert(normalize != null, "Optional custom filename validation is missing.");
            Func<string, string> clean = delegate(string value) { return (string)normalize.Invoke(null, new object[] { value }); };
            Assert(clean("  ") == null, "Blank filename did not preserve the original title.");
            Assert(clean("  Caf\u00e9 holiday.mp4  ") == "Caf\u00e9 holiday", "Custom filename whitespace/extension was not normalized.");
            Assert(clean("100% %(title)s") == "100% %(title)s", "Literal percent text was changed during validation.");
            Assert(clean("My trip.2026") == "My trip.2026", "A normal dotted filename was mistaken for a video extension.");
            Assert(clean("My trip...   ") == "My trip", "Trailing Windows-ignored dots/spaces were not normalized.");
            foreach (string name in new string[] { ".", "..", "...", ".mp4", "CON", "nul.mp4", "COM1.extra", "LPT9", "COM\u00b9", "LPT\u00b2.txt", "CONIN$", "CONOUT$", "AUX", "C:\\trip", "../trip", "bad/name", "bad\\name", "bad:name", "bad?name", "bad*name", "bad\"name", "bad<name", "bad>name", "bad|name", "bad\nname", new String('x', 121) })
            {
                bool rejected = false;
                try { clean(name); }
                catch (System.Reflection.TargetInvocationException ex) { rejected = ex.InnerException is ArgumentException; }
                Assert(rejected, "Unsafe custom filename was accepted: " + name);
            }
            List<string> custom = DownloaderEngine.BuildDownloadArguments(new DownloadRequest { FileName = "100% %(title)s.mp4" }, "https://example.invalid/video", @"Z:\not-created", null, null);
            Assert(custom[custom.IndexOf("--output") + 1] == "100%% %%(title)s.%(ext)s", "Custom filename percent sequences were treated as template syntax.");
            Assert(custom.Contains("--no-overwrites"), "Custom filename may overwrite an existing file.");
            List<string> original = DownloaderEngine.BuildDownloadArguments(new DownloadRequest { FileName = " " }, "https://example.invalid/video", @"Z:\not-created", null, null);
            Assert(original[original.IndexOf("--output") + 1] == "%(title).180B [%(id)s].%(ext)s", "Blank custom filename changed the original-title template.");
            Console.WriteLine("PASS custom filename validation: blank, Unicode, extension, literal percent, reserved/path/invalid/length rejection.");
        }

        private static void CheckUpdateCancellation(DownloaderEngine engine)
        {
            using (CancellationTokenSource canceled = new CancellationTokenSource()) {
                canceled.Cancel();
                foreach (Action operation in new Action[] {
                    delegate { engine.UpdateAsync(null, canceled.Token).GetAwaiter().GetResult(); },
                    delegate { engine.CheckUpdatesAsync(canceled.Token).GetAwaiter().GetResult(); },
                    delegate { engine.ListSupportedSitesAsync(canceled.Token).GetAwaiter().GetResult(); }
                }) {
                    bool observed = false;
                    try { operation(); } catch (OperationCanceledException) { observed = true; }
                    Assert(observed, "Canceled update/list operation continued.");
                }
            }
            Console.WriteLine("PASS cancellation before update, update check, and site listing; no installer run.");
        }

        private static void Assert(bool condition, string message)
        {
            if (!condition) throw new InvalidOperationException(message);
        }
    }
}
