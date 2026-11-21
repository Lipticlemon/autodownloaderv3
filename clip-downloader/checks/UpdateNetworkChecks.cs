using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using ClipDownloader;

internal static class UpdateNetworkChecks
{
    private static int Main()
    {
        Process server = null;
        try
        {
            string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "update-server.js");
           string node = new DownloaderEngine().FindNode() ?? "node.exe";
            server = Process.Start(new ProcessStartInfo(node, DownloaderEngine.QuoteArgument(script)) {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
            });
            string address = ReadLine(server);
            Uri uri;
            Assert(Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.Host == "127.0.0.1", "Loopback update server did not start.");

            Stopwatch elapsed = Stopwatch.StartNew();
            bool timedOut = false;
            using (CancellationTokenSource ceiling = new CancellationTokenSource(10000)) {
                try { new DownloaderEngine(address + "/stall", 250).CheckUpdatesAsync(ceiling.Token).GetAwaiter().GetResult(); }
                catch (TimeoutException) { timedOut = true; }
            }
            Assert(timedOut && elapsed.ElapsedMilliseconds < 8000, "Stalled async update check was not bounded by the deadline.");
            Console.WriteLine("PASS stalled HTTP release check: explicit deadline returned TimeoutException (" + elapsed.ElapsedMilliseconds + "ms including yt-dlp startup).");

            bool canceled = false;
            using (CancellationTokenSource cancellation = new CancellationTokenSource()) {
                Task<UpdateInfo> pending = new DownloaderEngine(address + "/cancel", 15000).CheckUpdatesAsync(cancellation.Token);
                string request;
                do { request = ReadLine(server); } while (request != "REQUEST /cancel");
                elapsed.Restart();
                cancellation.Cancel();
                try { pending.GetAwaiter().GetResult(); } catch (OperationCanceledException) { canceled = true; }
            }
            Assert(canceled && elapsed.ElapsedMilliseconds < 2000, "In-flight HTTP caller cancellation did not remain cancellation.");
            Console.WriteLine("PASS in-flight HTTP release check cancellation: " + elapsed.ElapsedMilliseconds + "ms.");

            foreach (string route in new string[] { "/error", "/invalid" }) {
                bool failed = false;
                try { new DownloaderEngine(address + route, 3000).CheckUpdatesAsync(CancellationToken.None).GetAwaiter().GetResult(); }
                catch (InvalidOperationException) { failed = true; }
                Assert(failed, "Invalid release response was mistaken for a valid update: " + route);
            }
            Console.WriteLine("PASS HTTP503 and malformed release responses report errors.");

            UpdateInfo future = new DownloaderEngine(address + "/valid", 3000).CheckUpdatesAsync(CancellationToken.None).GetAwaiter().GetResult();
            Assert(future.UpdateAvailable && future.LatestVersion == "9999.12.31", "Valid newer release was not recognized.");
            Console.WriteLine("PASS valid newer release recognized; no updater or installer executed.");
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine("FAIL " + ex); return 1; }
        finally {
            if (server != null) {
                try { if (!server.HasExited) server.Kill(); server.WaitForExit(5000); } catch (InvalidOperationException) { }
                server.Dispose();
            }
        }
    }

    private static string ReadLine(Process process)
    {
        Task<string> line = process.StandardOutput.ReadLineAsync();
        if (!line.Wait(15000)) throw new TimeoutException("Local fixture server did not respond.");
        if (line.Result == null) throw new InvalidOperationException("Local fixture server exited.");
        return line.Result;
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }
}
