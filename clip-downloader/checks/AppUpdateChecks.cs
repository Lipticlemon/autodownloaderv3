using System;
using System.Collections.Generic;
using System.CodeDom.Compiler;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.CSharp;
using ClipDownloader;

// Compile with the real updater/shared sources and /main:AppUpdateChecks.
// All EXEs are inert, locally compiled fixtures; no installed app or profile is used.
internal static class AppUpdateChecks
{
    private static string run, sources, oldApp, newApp, helper;
    private static int passed;
    private static RSACryptoServiceProvider signer;

    private static int Main(string[] args)
    {
        sources = args.Length > 0 ? Path.GetFullPath(args[0]) : Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
        run = Path.Combine(sources, "checks", "app-update-runs", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(run);
        try
        {
            using (signer = new RSACryptoServiceProvider(2048, new CspParameters(24)))
            {
                signer.PersistKeyInCsp = false;
                BuildFixtures();
                Check("signed feed, replay and tamper rejection", ManifestChecks);
                Check("ZIP allowlist, traversal, duplicate and expansion rejection", ArchiveChecks);
                Check("package checksum and signed executable version", PackageChecks);
                Check("HTTP signed staging, immutable release and signature-before-use", NetworkStageChecks);
                Check("HTTP redirect, size, timeout and cancellation", NetworkFailureChecks);
                Check("real file replacement and rollback after a locked target", RollbackChecks);
                Check("parent PID/start/path identity", ParentChecks);
                Check("helper reopens old app after verification fails before parent wait", HelperRecoveryChecks);
            }
            Console.WriteLine("PASS " + passed + " application update groups. Isolated fixtures: " + run);
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine("FAIL " + ex); Console.Error.WriteLine("Isolated fixtures retained: " + run); return 1; }
    }

    private static void Check(string name, Action action)
    {
        action(); passed++; Console.WriteLine("PASS " + name);
    }

    private static void BuildFixtures()
    {
        oldApp = Path.Combine(run, "old.exe"); newApp = Path.Combine(run, "new.exe");
        string fixture = "using System; using System.IO; using System.Threading; using System.Reflection; "
            + "[assembly:AssemblyVersion(\"{VERSION}\")] public static class Fixture { public static void Main(string[] args) { "
            + "if(args.Length>0 && args[0]==\"--exit\") { File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,\"parent-ready.txt\"),\"ready\"); Thread.Sleep(500); return; } "
            + "File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,\"reopened.txt\"),\"inert fixture reopened\"); } }";
        Compile(oldApp, new string[0], new string[] { fixture.Replace("{VERSION}", "1.0.0.0") }, null);
        Compile(newApp, new string[0], new string[] { fixture.Replace("{VERSION}", "2.0.0.0") }, null);
        helper = Path.Combine(run, "helper.exe");
        string[] files = new string[] { "UpdateApplier.cs", "AppUpdateEngine.cs", "AppUpdateConfig.cs", "DownloaderEngine.cs", "AppSettings.cs", "AppPaths.cs" };
        for (int i = 0; i < files.Length; i++) files[i] = Path.Combine(sources, files[i]);
        Compile(helper, files, null, "ClipDownloader.UpdateApplier");
    }

    private static void Compile(string output, string[] files, string[] code, string main)
    {
        using (CSharpCodeProvider compiler = new CSharpCodeProvider())
        {
            CompilerParameters options = new CompilerParameters(new string[] { "System.dll", "System.Core.dll", "System.Web.Extensions.dll", "System.IO.Compression.dll", "System.IO.Compression.FileSystem.dll" }, output, false);
            options.GenerateExecutable = true;
            options.CompilerOptions = "/langversion:5 /optimize+" + (main == null ? "" : " /main:" + main);
            CompilerResults result = code == null ? compiler.CompileAssemblyFromFile(options, files) : compiler.CompileAssemblyFromSource(options, code);
            if (result.Errors.HasErrors) throw new InvalidOperationException("Fixture compilation failed: " + result.Errors[0]);
        }
    }

    private static string Signed(string version, string url, string hash, long size)
    {
        string payload = AppUpdateProtocol.Serializer().Serialize(new { schema = 1, version = version, url = url, sha256 = hash, size = size, notes = "Locally signed fixture." });
        return Envelope(Encoding.UTF8.GetBytes(payload), signer);
    }

    private static string Envelope(byte[] payload, RSACryptoServiceProvider key)
    {
        return AppUpdateProtocol.Serializer().Serialize(new { payload = Convert.ToBase64String(payload), signature = Convert.ToBase64String(key.SignData(payload, CryptoConfig.MapNameToOID("SHA256"))) });
    }

    private static AppRelease Read(string envelope, Uri feed)
    {
        return AppUpdateProtocol.ReadRelease(envelope, signer.ToXmlString(false), feed, new Version(1, 0, 0, 0), feed.IsLoopback);
    }

    private static void ManifestChecks()
    {
        Uri feed = new Uri("https://updates.example.test/latest.json");
        string envelope = Signed("2.0.0", "https://updates.example.test/packages/2.0.0.zip", new string('a', 64), 100);
        Assert(Read(envelope, feed).UpdateAvailable, "A correctly signed newer release was rejected.");
        Assert(!Read(Signed("1.0.0", "https://updates.example.test/packages/1.0.0.zip", new string('a', 64), 100), feed).UpdateAvailable, "A replay was offered as an update.");
        Assert(!Read(Signed("0.9.0", "https://updates.example.test/packages/0.9.0.zip", new string('a', 64), 100), feed).UpdateAvailable, "A downgrade was offered.");
        Dictionary<string, object> changed = AppUpdateProtocol.Serializer().Deserialize<Dictionary<string, object>>(envelope);
        byte[] payload = Convert.FromBase64String((string)changed["payload"]); payload[4] ^= 1;
        changed["payload"] = Convert.ToBase64String(payload);
        Reject<InvalidDataException>(delegate { Read(AppUpdateProtocol.Serializer().Serialize(changed), feed); }, "An altered manifest passed its signature.");
        using (RSACryptoServiceProvider wrong = new RSACryptoServiceProvider(2048, new CspParameters(24)))
        {
            wrong.PersistKeyInCsp = false;
            Reject<InvalidDataException>(delegate { AppUpdateProtocol.ReadRelease(envelope, wrong.ToXmlString(false), feed, new Version(1, 0), false); }, "The wrong public key was accepted.");
        }
        foreach (string url in new string[] { "http://updates.example.test/packages/2.0.0.zip", "https://evil.example.test/packages/2.0.0.zip", "https://updates.example.test:444/packages/2.0.0.zip", "https://updates.example.test/packages/2.0.0.zip?q=1", "https://user@updates.example.test/packages/2.0.0.zip", "https://updates.example.test/wrong.zip" })
            Reject<InvalidDataException>(delegate { Read(Signed("2.0.0", url, new string('a', 64), 100), feed); }, "A disallowed package origin/path was accepted: " + url);
        Reject<InvalidDataException>(delegate { Read(Signed("2.0.0", "https://updates.example.test/packages/2.0.0.zip", new string('a', 64), 20L * 1024 * 1024 + 1), feed); }, "An oversized signed package was accepted.");
        Reject<InvalidDataException>(delegate { new AppUpdateEngine("http://updates.example.test/latest.json", signer.ToXmlString(false), "1.0.0", run, false, run, 1000); }, "An insecure feed was accepted.");
    }

    private static string Zip(string name, string extra, bool duplicate, bool missing, bool huge)
    {
        string path = Path.Combine(run, name + ".zip");
        using (FileStream file = File.Create(path))
        using (ZipArchive archive = new ZipArchive(file, ZipArchiveMode.Create))
        {
            for (int i = 0; i < AppUpdateProtocol.FileNames.Length - (missing ? 1 : 0); i++)
            {
                ZipArchiveEntry entry = archive.CreateEntry(AppUpdateProtocol.FileNames[i]);
                using (Stream output = entry.Open())
                {
                    if (huge && i == 2) { byte[] block = new byte[32768]; for (int blockIndex = 0; blockIndex < 641; blockIndex++) output.Write(block, 0, block.Length); }
                    else if (i == 0) { byte[] bytes = File.ReadAllBytes(newApp); output.Write(bytes, 0, bytes.Length); }
                    else { byte[] bytes = Encoding.UTF8.GetBytes("new fixture " + i); output.Write(bytes, 0, bytes.Length); }
                }
            }
            if (extra != null || duplicate)
            {
                ZipArchiveEntry entry = archive.CreateEntry(duplicate ? "Clip Downloader.exe" : extra);
                using (Stream output = entry.Open())
                {
                    output.WriteByte(1);
                }
            }
        }
        return path;
    }

    private static void ArchiveChecks()
    {
        AppUpdateProtocol.ValidateArchive(Zip("valid", null, false, false, false));
        foreach (string entry in new string[] { "../escaped.txt", "..\\escaped.txt", "/absolute.txt", "folder/app.ico", "unexpected.txt", "APP.ICO" })
        {
            string archive = Zip("invalid-" + Guid.NewGuid().ToString("N"), entry, false, false, false);
            Reject<InvalidDataException>(delegate { AppUpdateProtocol.ValidateArchive(archive); }, "An unsafe ZIP entry was accepted: " + entry);
        }
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.ValidateArchive(Zip("duplicate", null, true, false, false)); }, "A duplicate ZIP entry was accepted.");
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.ValidateArchive(Zip("missing", null, false, true, false)); }, "An incomplete ZIP was accepted.");
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.ValidateArchive(Zip("huge", null, false, false, true)); }, "An oversized expanded entry was accepted.");
        Assert(!File.Exists(Path.Combine(run, "escaped.txt")), "ZIP validation wrote outside the stage.");
    }

    private static string Hash(string file)
    {
        using (SHA256 sha = SHA256.Create()) using (Stream input = File.OpenRead(file)) return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    private static AppRelease PackageRelease(string file, string version)
    {
        return new AppRelease { Version = version, PackageSha256 = Hash(file), PackageSize = new FileInfo(file).Length };
    }

    private static void PackageChecks()
    {
        string zip = Zip("versioned", null, false, false, false);
        AppRelease release = PackageRelease(zip, "2.0.0");
        AppUpdateProtocol.VerifyPackage(zip, release);
        AppUpdateProtocol.VerifyApplicationVersion(zip, release, run);
        release.PackageSha256 = new string('0', 64);
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.VerifyPackage(zip, release); }, "A checksum mismatch passed.");
        release.PackageSize++;
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.VerifyPackage(zip, release); }, "A truncated/incorrect package size passed.");
        release = PackageRelease(zip, "3.0.0");
        Reject<InvalidDataException>(delegate { AppUpdateProtocol.VerifyApplicationVersion(zip, release, run); }, "The executable version differed from the signed version.");
        Assert(Directory.GetFiles(run, ".inspect-*.exe").Length == 0, "Version inspection left an executable behind.");
    }

    private static AppUpdateEngine Engine(Loopback server, string name, int timeout)
    {
        string install = Path.Combine(run, name + "-install"); Directory.CreateDirectory(install);
        File.Copy(helper, Path.Combine(install, "Clip Downloader.Updater.exe"));
        return new AppUpdateEngine(server.Url + "latest.json", signer.ToXmlString(false), "1.0.0", install, true, Path.Combine(run, name + "-stages"), timeout);
    }

    private static void NetworkStageChecks()
    {
        string zip = Zip("network", null, false, false, false);
        byte[] package = File.ReadAllBytes(zip);
        using (Loopback server = new Loopback())
        {
            string envelope = Signed("2.0.0", server.Url + "packages/2.0.0.zip", Hash(zip), package.Length);
            server.Reply = delegate(string path) { return new Reply(path == "/latest.json" ? Encoding.UTF8.GetBytes(envelope) : package); };
            AppUpdateEngine engine = Engine(server, "network", 5000);
            AppRelease release = engine.CheckAsync(CancellationToken.None).GetAwaiter().GetResult();
            release.PackageUrl = "https://evil.example.test/arbitrary.zip"; release.PackageSha256 = new string('0', 64); release.PackageSize = 1; release.Version = "9.9.9";
            string stage = engine.StageAsync(release, null, CancellationToken.None).GetAwaiter().GetResult();
            Assert(File.Exists(Path.Combine(stage, "job.json")) && Hash(Path.Combine(stage, "package.zip")) == Hash(zip), "Staging trusted mutable release fields instead of the signed envelope.");
            int before = server.RequestCount;
            Dictionary<string, object> changed = AppUpdateProtocol.Serializer().Deserialize<Dictionary<string, object>>(envelope);
            changed["signature"] = Convert.ToBase64String(new byte[256]); release.EnvelopeJson = AppUpdateProtocol.Serializer().Serialize(changed);
            Reject<InvalidDataException>(delegate { engine.StageAsync(release, null, CancellationToken.None).GetAwaiter().GetResult(); }, "An unsigned release was staged.");
            Assert(server.RequestCount == before, "The package was requested before the release signature was verified.");

            string wrongVersion = Signed("3.0.0", server.Url + "packages/3.0.0.zip", Hash(zip), package.Length);
            server.Reply = delegate(string path) { return new Reply(package); };
            Reject<InvalidDataException>(delegate { engine.StageAsync(Read(wrongVersion, new Uri(server.Url + "latest.json")), null, CancellationToken.None).GetAwaiter().GetResult(); }, "A mismatched executable version reached the ready stage.");
            AppRelease cleanRelease = Read(envelope, new Uri(server.Url + "latest.json"));
            server.Reply = delegate(string path) { return new Reply(package) { ClaimedLength = package.Length + 1 }; };
            Reject<InvalidDataException>(delegate { engine.StageAsync(cleanRelease, null, CancellationToken.None).GetAwaiter().GetResult(); }, "A package Content-Length above its signed size was accepted.");
            server.Reply = delegate(string path) { return new Reply(new byte[package.Length + 1]) { OmitLength = true }; };
            Reject<InvalidDataException>(delegate { engine.StageAsync(cleanRelease, null, CancellationToken.None).GetAwaiter().GetResult(); }, "A streamed package above its signed size was accepted.");
            byte[] changedPackage = (byte[])package.Clone(); changedPackage[changedPackage.Length / 2] ^= 1;
            server.Reply = delegate(string path) { return new Reply(changedPackage); };
            Reject<InvalidDataException>(delegate { engine.StageAsync(cleanRelease, null, CancellationToken.None).GetAwaiter().GetResult(); }, "A package with an incorrect signed checksum was staged.");
            Assert(Directory.GetDirectories(Path.Combine(run, "network-stages")).Length == 1, "Rejected staging left a partial release folder.");
        }
    }

    private static void NetworkFailureChecks()
    {
        using (Loopback server = new Loopback())
        {
            AppUpdateEngine engine = Engine(server, "failure", 250);
            server.Reply = delegate(string path) { return new Reply(new byte[0]) { Status = "302 Found", ExtraHeaders = "Location: " + server.Url + "other.json\r\n" }; };
            Reject<InvalidOperationException>(delegate { engine.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(); }, "A redirect was followed.");
            server.Reply = delegate(string path) { return new Reply(new byte[0]) { ClaimedLength = 65537 }; };
            Reject<InvalidDataException>(delegate { engine.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(); }, "An oversized Content-Length was accepted.");
            server.Reply = delegate(string path) { return new Reply(new byte[65537]) { OmitLength = true }; };
            Reject<InvalidDataException>(delegate { engine.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(); }, "An oversized stream without Content-Length was accepted.");
            server.Reply = delegate(string path) { return new Reply(new byte[0]) { Delay = 2000 }; };
            Reject<TimeoutException>(delegate { engine.CheckAsync(CancellationToken.None).GetAwaiter().GetResult(); }, "The request deadline was ignored.");
        }
        using (Loopback server = new Loopback())
        {
            AppUpdateEngine engine = Engine(server, "cancel", 5000);
            server.Reply = delegate(string path) { return new Reply(new byte[0]) { Delay = 2000 }; };
            using (CancellationTokenSource cancel = new CancellationTokenSource(150))
                Reject<OperationCanceledException>(delegate { engine.CheckAsync(cancel.Token).GetAwaiter().GetResult(); }, "Cancellation became a network error or was ignored.");
        }
        string zip = Zip("cancel-package", null, false, false, false);
        using (Loopback server = new Loopback())
        {
            AppUpdateEngine engine = Engine(server, "cancel-stage", 5000);
            AppRelease release = Read(Signed("2.0.0", server.Url + "packages/2.0.0.zip", Hash(zip), new FileInfo(zip).Length), new Uri(server.Url + "latest.json"));
            server.Reply = delegate(string path) { return new Reply(new byte[0]) { Delay = 2000 }; };
            using (CancellationTokenSource cancel = new CancellationTokenSource(150))
                Reject<OperationCanceledException>(delegate { engine.StageAsync(release, null, cancel.Token).GetAwaiter().GetResult(); }, "Stage cancellation was ignored.");
            Assert(Directory.GetDirectories(Path.Combine(run, "cancel-stage-stages")).Length == 0, "Cancelled staging retained a partial release.");
        }
    }

    private static void RollbackChecks()
    {
        string zip = Zip("rollback", null, false, false, false), install = Path.Combine(run, "rollback-install"), stage = Path.Combine(run, "rollback-stage");
        Directory.CreateDirectory(install); Directory.CreateDirectory(stage);
        Dictionary<string, byte[]> old = new Dictionary<string, byte[]>();
        foreach (string name in AppUpdateProtocol.FileNames) { byte[] bytes = Encoding.UTF8.GetBytes("old fixture " + name); old[name] = bytes; File.WriteAllBytes(Path.Combine(install, name), bytes); }
        File.WriteAllText(Path.Combine(install, "settings.json"), "preserve user settings");
        using (FileStream locked = new FileStream(Path.Combine(install, "Clip Downloader.exe.config"), FileMode.Open, FileAccess.Read, FileShare.Read))
            Reject<IOException>(delegate { UpdateApplier.ApplyFiles(zip, install, stage, null); }, "A locked application target did not abort replacement.");
        foreach (string name in AppUpdateProtocol.FileNames) Assert(Equal(File.ReadAllBytes(Path.Combine(install, name)), old[name]), "Rollback failed to restore " + name);
        Assert(File.ReadAllText(Path.Combine(install, "settings.json")) == "preserve user settings", "Rollback touched settings.");
        Assert(Directory.GetFiles(install, ".clip-update-*.tmp").Length == 0, "Rollback left replacement files in the app folder.");
        UpdateApplier.ApplyFiles(zip, install, stage, null);
        Assert(Hash(Path.Combine(install, "Clip Downloader.exe")) == Hash(newApp), "A recovered update did not apply the replacement executable.");
        Assert(File.ReadAllText(Path.Combine(install, "settings.json")) == "preserve user settings", "Successful apply touched settings.");

        string absentInstall = Path.Combine(run, "absent-install"), absentStage = Path.Combine(run, "absent-stage");
        Directory.CreateDirectory(absentInstall); Directory.CreateDirectory(absentStage);
        Reject<IOException>(delegate { UpdateApplier.ApplyFiles(zip, absentInstall, absentStage, delegate(int index) { if (index == 1) throw new IOException("Injected interruption after first new file."); }); }, "The interruption was swallowed.");
        Assert(Directory.GetFiles(absentInstall).Length == 0, "Rollback retained a file that did not exist before the update.");
    }

    private static void ParentChecks()
    {
        using (Process current = Process.GetCurrentProcess())
        {
            UpdateJob wrongStart = new UpdateJob { ParentId = current.Id, ParentStartUtcTicks = current.StartTime.ToUniversalTime().Ticks + 1, ParentExecutable = current.MainModule.FileName };
            Reject<InvalidDataException>(delegate { UpdateApplier.WaitForParent(wrongStart); }, "A reused PID/wrong start time was accepted.");
            UpdateJob wrongPath = new UpdateJob { ParentId = current.Id, ParentStartUtcTicks = current.StartTime.ToUniversalTime().Ticks, ParentExecutable = oldApp };
            Reject<InvalidDataException>(delegate { UpdateApplier.WaitForParent(wrongPath); }, "The parent executable identity was ignored.");
        }
        using (Process parent = Process.Start(new ProcessStartInfo(oldApp, "--exit") { UseShellExecute = false, CreateNoWindow = true }))
        {
            UpdateJob job = new UpdateJob { ParentId = parent.Id, ParentStartUtcTicks = parent.StartTime.ToUniversalTime().Ticks, ParentExecutable = oldApp };
            string ready = Path.Combine(run, "parent-ready.txt");
            Stopwatch deadline = Stopwatch.StartNew(); while (!File.Exists(ready) && deadline.ElapsedMilliseconds < 3000) Thread.Sleep(10);
            Assert(File.Exists(ready), "The inert parent did not finish startup.");
            UpdateApplier.WaitForParent(job);
            Assert(parent.HasExited, "The helper returned before its verified parent exited.");
            UpdateApplier.WaitForParent(job);
        }
    }

    private static void HelperRecoveryChecks()
    {
        HelperRecoveryCheck(true);
        HelperRecoveryCheck(false);
    }

    private static void HelperRecoveryCheck(bool alreadyExited)
    {
        string name = alreadyExited ? "recovery-exited" : "recovery-closing";
        string install = Path.Combine(run, name + "-install"), stage = Path.Combine(run, name + "-stage");
        Directory.CreateDirectory(install); Directory.CreateDirectory(stage);
        string app = Path.Combine(install, "Clip Downloader.exe"); File.Copy(oldApp, app);
        string stagedHelper = Path.Combine(stage, "Clip Downloader.Updater.exe"); File.Copy(helper, stagedHelper);
        UpdateJob job;
        using (Process parent = Process.Start(new ProcessStartInfo(app, "--exit") { UseShellExecute = false, CreateNoWindow = true }))
        {
            job = new UpdateJob { ParentId = parent.Id, ParentStartUtcTicks = parent.StartTime.ToUniversalTime().Ticks, ParentExecutable = app, InstallDirectory = install };
            string ready = Path.Combine(install, "parent-ready.txt");
            Stopwatch startup = Stopwatch.StartNew(); while (!File.Exists(ready) && startup.ElapsedMilliseconds < 3000) Thread.Sleep(10);
            Assert(File.Exists(ready), "The recovery parent did not finish startup.");
            if (alreadyExited) Assert(parent.WaitForExit(5000), "The inert parent fixture did not exit.");
            File.WriteAllText(Path.Combine(stage, "job.json"), AppUpdateProtocol.Serializer().Serialize(job));
            File.WriteAllText(Path.Combine(stage, "release.json"), "{}");
            using (Process applier = Process.Start(new ProcessStartInfo(stagedHelper, "--apply " + DownloaderEngine.QuoteArgument(stage)) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = stage }))
            {
                Assert(applier.WaitForExit(8000), "The helper did not finish a rejected release.");
                Assert(applier.ExitCode == 1 && File.Exists(Path.Combine(stage, "error.txt")), "The helper did not record its validation failure.");
            }
            Assert(parent.WaitForExit(1000), "The helper returned before the recovery parent exited.");
        }
        string marker = Path.Combine(install, "reopened.txt");
        Stopwatch deadline = Stopwatch.StartNew(); while (!File.Exists(marker) && deadline.ElapsedMilliseconds < 3000) Thread.Sleep(20);
        Assert(File.Exists(marker), "The old app remained closed after helper validation failed before WaitForParent.");
        Assert(Hash(app) == Hash(oldApp), "The helper modified the app on a rejected release.");
    }

    private static bool Equal(byte[] left, byte[] right)
    {
        if (left.Length != right.Length) return false; for (int i = 0; i < left.Length; i++) if (left[i] != right[i]) return false; return true;
    }

    private static void Assert(bool value, string message) { if (!value) throw new InvalidOperationException(message); }
    private static void Reject<T>(Action action, string message) where T : Exception
    {
        try { action(); } catch (T) { return; } throw new InvalidOperationException(message);
    }

    private sealed class Reply
    {
        internal byte[] Body; internal string Status = "200 OK", ExtraHeaders = ""; internal long ClaimedLength = -1; internal bool OmitLength; internal int Delay;
        internal Reply(byte[] body) { Body = body; }
    }

    private sealed class Loopback : IDisposable
    {
        private readonly TcpListener listener; private readonly Thread thread; private readonly ManualResetEvent stop = new ManualResetEvent(false);
        private TcpClient active; private int requests;
        internal Func<string, Reply> Reply;
        internal readonly string Url;
        internal int RequestCount { get { return Interlocked.CompareExchange(ref requests, 0, 0); } }
        internal Loopback()
        {
            listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
            Url = "http://127.0.0.1:" + ((IPEndPoint)listener.LocalEndpoint).Port + "/";
            thread = new Thread(Serve) { IsBackground = true }; thread.Start();
        }
        private void Serve()
        {
            while (!stop.WaitOne(0))
            {
                try
                {
                    using (TcpClient client = listener.AcceptTcpClient())
                    {
                        active = client;
                        using (NetworkStream stream = client.GetStream())
                        {
                            stream.ReadTimeout = 3000;
                            StringBuilder request = new StringBuilder(); int next;
                            while (request.Length < 8192 && (next = stream.ReadByte()) >= 0) { request.Append((char)next); if (request.ToString().EndsWith("\r\n\r\n", StringComparison.Ordinal)) break; }
                            string[] first = request.ToString().Split(' '); Interlocked.Increment(ref requests);
                            Reply response = Reply(first.Length > 1 ? first[1] : "/");
                            if (stop.WaitOne(response.Delay)) continue;
                            string header = "HTTP/1.1 " + response.Status + "\r\nConnection: close\r\n" + response.ExtraHeaders
                                + (response.OmitLength ? "" : "Content-Length: " + (response.ClaimedLength < 0 ? response.Body.Length : response.ClaimedLength) + "\r\n") + "\r\n";
                            byte[] bytes = Encoding.ASCII.GetBytes(header); stream.Write(bytes, 0, bytes.Length); stream.Write(response.Body, 0, response.Body.Length);
                        }
                    }
                }
                catch (SocketException) { if (stop.WaitOne(0)) break; }
                catch (IOException) { }
                catch (ObjectDisposedException) { if (stop.WaitOne(0)) break; }
                finally { active = null; }
            }
        }
        public void Dispose()
        {
            stop.Set(); listener.Stop(); TcpClient client = active; if (client != null) client.Close(); thread.Join(3000); stop.Dispose();
        }
    }
}
