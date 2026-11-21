using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ClipDownloader
{
    public interface IAppUpdater
    {
        Task<AppRelease> CheckAsync(CancellationToken cancellationToken);
        Task<string> StageAsync(AppRelease release, IProgress<DownloadProgress> progress, CancellationToken cancellationToken);
        void LaunchApply(string stagingDirectory);
    }

    public sealed class AppRelease
    {
        public string Version, Notes, PackageUrl, PackageSha256;
        public long PackageSize;
        public bool UpdateAvailable;
        public string EnvelopeJson;
    }

    public sealed class AppUpdateEngine : IAppUpdater
    {
        private readonly Uri feed;
        private readonly string publicKey, installDirectory, stagingRoot;
        private readonly Version currentVersion;
        private readonly bool allowLoopback;
        private readonly int timeoutMilliseconds;

        public AppUpdateEngine() : this(AppUpdateConfig.FeedUrl, AppUpdateConfig.PublicKeyXml,
            Assembly.GetExecutingAssembly().GetName().Version.ToString(), AppDomain.CurrentDomain.BaseDirectory, false,
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "updates"), 15000) { }

        public AppUpdateEngine(string feedUrl, string publicKeyXml, string installedVersion, string appDirectory,
            bool allowLoopbackForTests, string stageDirectory, int deadlineMilliseconds)
        {
            feed = new Uri(feedUrl, UriKind.Absolute);
            allowLoopback = allowLoopbackForTests;
            AppUpdateProtocol.ValidateFeed(feed, allowLoopback);
            publicKey = publicKeyXml;
            currentVersion = AppUpdateProtocol.ParseVersion(installedVersion);
            installDirectory = Path.GetFullPath(appDirectory).TrimEnd(Path.DirectorySeparatorChar);
            stagingRoot = Path.GetFullPath(stageDirectory);
            if (deadlineMilliseconds < 100 || deadlineMilliseconds > 120000) throw new ArgumentOutOfRangeException("deadlineMilliseconds");
            timeoutMilliseconds = deadlineMilliseconds;
        }

        public async Task<AppRelease> CheckAsync(CancellationToken cancellationToken)
        {
            byte[] bytes = await FetchAsync(feed, 65536, null, cancellationToken).ConfigureAwait(false);
            string envelope = new UTF8Encoding(false, true).GetString(bytes);
            return AppUpdateProtocol.ReadRelease(envelope, publicKey, feed, currentVersion, allowLoopback);
        }

        public async Task<string> StageAsync(AppRelease release, IProgress<DownloadProgress> progress, CancellationToken cancellationToken)
        {
            if (release == null) throw new ArgumentNullException("release");
            AppRelease verified = AppUpdateProtocol.ReadRelease(release.EnvelopeJson, publicKey, feed, currentVersion, allowLoopback);
            if (!verified.UpdateAvailable) throw new InvalidOperationException("This application update is not newer than the installed version.");
            string launcher = Path.Combine(installDirectory, "Clip Downloader.Updater.exe");
            if (!File.Exists(launcher)) throw new InvalidOperationException("The application update helper is missing. Install the current Clip Downloader setup once to enable application updates.");
            string stage = Path.Combine(stagingRoot, verified.Version + "-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            bool complete = false;
            try
            {
                if (progress != null) progress.Report(new DownloadProgress { Stage = "Downloading app update", Detail = "Downloading Clip Downloader " + verified.Version + "…" });
                string package = Path.Combine(stage, "package.zip");
                await FetchAsync(new Uri(verified.PackageUrl), verified.PackageSize, package, cancellationToken).ConfigureAwait(false);
                cancellationToken.ThrowIfCancellationRequested();
                AppUpdateProtocol.VerifyPackage(package, verified);
                // Validate archive structure before the user-facing app closes.
                AppUpdateProtocol.ValidateArchive(package);
                AppUpdateProtocol.VerifyApplicationVersion(package, verified, stage);
                File.WriteAllText(Path.Combine(stage, "release.json"), verified.EnvelopeJson, new UTF8Encoding(false));
                using (Process parent = Process.GetCurrentProcess())
                {
                    UpdateJob job = new UpdateJob { InstallDirectory = installDirectory, ParentId = parent.Id,
                        ParentStartUtcTicks = parent.StartTime.ToUniversalTime().Ticks, ParentExecutable = parent.MainModule.FileName };
                    File.WriteAllText(Path.Combine(stage, "job.json"), AppUpdateProtocol.Serializer().Serialize(job), new UTF8Encoding(false));
                }
                File.Copy(launcher, Path.Combine(stage, "Clip Downloader.Updater.exe"));
                string config = launcher + ".config";
                if (File.Exists(config)) File.Copy(config, Path.Combine(stage, "Clip Downloader.Updater.exe.config"));
                cancellationToken.ThrowIfCancellationRequested();
                complete = true;
                if (progress != null) progress.Report(new DownloadProgress { Stage = "App update ready", Detail = "The app will restart to finish updating.", Percent = 100 });
                return stage;
            }
            finally
            {
                if (!complete) DeleteStageFiles(stage);
            }
        }

        public void LaunchApply(string stagingDirectory)
        {
            string stage = Path.GetFullPath(stagingDirectory).TrimEnd(Path.DirectorySeparatorChar);
            string root = stagingRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!stage.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("The update staging directory is invalid.");
            if (!File.Exists(Path.Combine(stage, "release.json")) || !File.Exists(Path.Combine(stage, "job.json"))) throw new InvalidOperationException("The application update is incomplete.");
            string helper = Path.Combine(stage, "Clip Downloader.Updater.exe");
            using (Process launched = Process.Start(new ProcessStartInfo(helper, "--apply " + DownloaderEngine.QuoteArgument(stage)) {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = stage }))
            { if (launched == null) throw new InvalidOperationException("The application update helper could not start."); }
        }

        private async Task<byte[]> FetchAsync(Uri uri, long limit, string destination, CancellationToken caller)
        {
            caller.ThrowIfCancellationRequested();
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(uri);
            request.AllowAutoRedirect = false;
            request.Timeout = timeoutMilliseconds;
            request.ReadWriteTimeout = timeoutMilliseconds;
            request.UserAgent = "ClipDownloader-AppUpdater/1.1";
            using (CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(caller))
            {
                timeout.CancelAfter(timeoutMilliseconds);
                using (timeout.Token.Register(request.Abort))
                {
                    try
                    {
                        using (HttpWebResponse response = (HttpWebResponse)await request.GetResponseAsync().ConfigureAwait(false))
                        {
                            if (response.StatusCode != HttpStatusCode.OK) throw new InvalidOperationException("The application update server returned an unexpected response.");
                            if (response.ContentLength > limit) throw new InvalidDataException("The application update download is larger than its allowed size.");
                            using (Stream input = response.GetResponseStream())
                            using (Stream output = destination == null ? (Stream)new MemoryStream() : new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                            {
                                byte[] buffer = new byte[32768];
                                long total = 0;
                                int count;
                                while ((count = await input.ReadAsync(buffer, 0, buffer.Length, timeout.Token).ConfigureAwait(false)) > 0)
                                {
                                    total += count;
                                    if (total > limit) throw new InvalidDataException("The application update download exceeded its allowed size.");
                                    await output.WriteAsync(buffer, 0, count, timeout.Token).ConfigureAwait(false);
                                }
                                timeout.Token.ThrowIfCancellationRequested();
                                return destination == null ? ((MemoryStream)output).ToArray() : null;
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        caller.ThrowIfCancellationRequested();
                        if (timeout.IsCancellationRequested) throw new TimeoutException("The application update server took too long to respond. Try again later.", ex);
                        throw;
                    }
                }
            }
        }

        private static void DeleteStageFiles(string directory)
        {
            // Only remove files created by this staging operation, never recursive user folders.
            foreach (string name in new string[] { "package.zip", "release.json", "job.json", "Clip Downloader.Updater.exe", "Clip Downloader.Updater.exe.config" })
            { try { File.Delete(Path.Combine(directory, name)); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
            try { Directory.Delete(directory, false); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }

        public static void CleanupOldUpdateFiles()
{
    string defaultStaging = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "updates");
    CleanupOldUpdateFiles(defaultStaging, AppDomain.CurrentDomain.BaseDirectory);
}
internal static void CleanupOldUpdateFiles(string stagingDirectoryRoot, string appDirectory)
        {
            if (!String.IsNullOrWhiteSpace(stagingDirectoryRoot) && Directory.Exists(stagingDirectoryRoot))
            {
                try
                {
                    if ((File.GetAttributes(stagingDirectoryRoot) & FileAttributes.ReparsePoint) == 0)
                    {
                        foreach (string dir in Directory.GetDirectories(stagingDirectoryRoot))
                        {
                            DeleteDirectoryWithRetry(dir);
                        }
                        foreach (string file in Directory.GetFiles(stagingDirectoryRoot))
                        {
                            try { File.Delete(file); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                        }
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            if (!String.IsNullOrWhiteSpace(appDirectory) && Directory.Exists(appDirectory))
            {
                try
                {
                    if ((File.GetAttributes(appDirectory) & FileAttributes.ReparsePoint) == 0)
                    {
                        foreach (string tmp in Directory.GetFiles(appDirectory, ".clip-update-*.tmp"))
                        {
                            try { File.Delete(tmp); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                        }
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }

        private static void DeleteDirectoryWithRetry(string path)
        {
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    if (!Directory.Exists(path)) return;
                    if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return;
                    Directory.Delete(path, true);
                    return;
                }
                catch (IOException) { Thread.Sleep(300); }
                catch (UnauthorizedAccessException) { Thread.Sleep(300); }
            }
        }
    }

    internal sealed class UpdateJob
    {
        public string InstallDirectory, ParentExecutable;
        public int ParentId;
        public long ParentStartUtcTicks;
    }

    internal static class AppUpdateProtocol
    {
        internal const long MaximumPackageBytes = 20 * 1024 * 1024;
        internal static readonly string[] FileNames = new string[] {
            "Clip Downloader.exe", "Clip Downloader.exe.config", "app.ico", "Clip Downloader.Updater.exe", "Clip Downloader.Updater.exe.config" };

        internal static JavaScriptSerializer Serializer() { return new JavaScriptSerializer { MaxJsonLength = 65536, RecursionLimit = 16 }; }

        internal static void ValidateFeed(Uri feed, bool allowLoopback)
        {
            if (!feed.IsAbsoluteUri || !String.IsNullOrEmpty(feed.UserInfo) || !String.IsNullOrEmpty(feed.Query) || !String.IsNullOrEmpty(feed.Fragment)
                || !(feed.Scheme == Uri.UriSchemeHttps || (allowLoopback && feed.Scheme == Uri.UriSchemeHttp && feed.IsLoopback)))
                throw new InvalidDataException("Application updates require a trusted HTTPS update address.");
        }

        internal static Version ParseVersion(string value)
        {
            Version version;
            if (value == null || !Regex.IsMatch(value, @"^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$") || !Version.TryParse(value, out version)
                || version.Major > 65535 || version.Minor > 65535 || version.Build > 65535 || version.Revision > 65535)
                throw new InvalidDataException("The application update version is invalid.");
            return new Version(version.Major, version.Minor, Math.Max(0, version.Build), Math.Max(0, version.Revision));
        }

        internal static AppRelease ReadRelease(string envelopeJson, string publicKeyXml, Uri feed, Version currentVersion, bool allowLoopback)
        {
            ValidateFeed(feed, allowLoopback);
            if (String.IsNullOrWhiteSpace(envelopeJson) || Encoding.UTF8.GetByteCount(envelopeJson) > 65536) throw new InvalidDataException("The application update response is invalid.");
            Dictionary<string, object> envelope = Serializer().Deserialize<Dictionary<string, object>>(envelopeJson);
            string payloadText = StringValue(envelope, "payload"), signatureText = StringValue(envelope, "signature");
            byte[] payload, signature;
            try { payload = Convert.FromBase64String(payloadText); signature = Convert.FromBase64String(signatureText); }
            catch (FormatException e) { throw new InvalidDataException("The application update signature is invalid.", e); }
            if (payload.Length == 0 || payload.Length > 32768 || signature.Length < 256 || signature.Length > 1024) throw new InvalidDataException("The application update signature is invalid.");
            using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider(new CspParameters(24)))
            {
                rsa.PersistKeyInCsp = false;
                rsa.FromXmlString(publicKeyXml);
                if (!rsa.VerifyData(payload, CryptoConfig.MapNameToOID("SHA256"), signature)) throw new InvalidDataException("The application update could not be verified. It was not installed.");
            }
            Dictionary<string, object> manifest = Serializer().Deserialize<Dictionary<string, object>>(new UTF8Encoding(false, true).GetString(payload));
            object schema, size;
            if (manifest == null || !manifest.TryGetValue("schema", out schema) || !(schema is int) || (int)schema != 1
                || !manifest.TryGetValue("size", out size) || (!(size is int) && !(size is long))) throw new InvalidDataException("The signed application update manifest is invalid.");
            string versionText = StringValue(manifest, "version");
            Version version = ParseVersion(versionText);
            long packageSize = Convert.ToInt64(size, CultureInfo.InvariantCulture);
            string urlText = StringValue(manifest, "url"), hash = StringValue(manifest, "sha256");
            Uri package;
            if (packageSize < 1 || packageSize > MaximumPackageBytes || !Regex.IsMatch(hash, "^[a-f0-9]{64}$")
                || !Uri.TryCreate(urlText, UriKind.Absolute, out package) || package.Scheme != feed.Scheme
                || !String.Equals(package.IdnHost, feed.IdnHost, StringComparison.OrdinalIgnoreCase) || package.Port != feed.Port
                || !String.IsNullOrEmpty(package.UserInfo) || !String.IsNullOrEmpty(package.Query) || !String.IsNullOrEmpty(package.Fragment)
                || package.AbsolutePath != "/packages/" + versionText + ".zip")
                throw new InvalidDataException("The signed application update package address or size is invalid.");
            string notes = manifest.ContainsKey("notes") ? StringValue(manifest, "notes") : "";
            if (notes.Length > 5000) throw new InvalidDataException("The update notes are too long.");
            return new AppRelease { Version = versionText, Notes = notes, PackageUrl = package.AbsoluteUri, PackageSha256 = hash,
                PackageSize = packageSize, UpdateAvailable = version > currentVersion, EnvelopeJson = envelopeJson };
        }

        private static string StringValue(Dictionary<string, object> values, string key)
        {
            object value;
            if (values == null || !values.TryGetValue(key, out value) || !(value is string)) throw new InvalidDataException("The application update response is missing " + key + ".");
            return (string)value;
        }

        internal static void VerifyPackage(string packageFile, AppRelease release)
        {
            FileInfo info = new FileInfo(packageFile);
            if (!info.Exists || info.Length != release.PackageSize || info.Length > MaximumPackageBytes) throw new InvalidDataException("The application update download is incomplete.");
            using (SHA256 hash = SHA256.Create())
            using (FileStream stream = File.OpenRead(packageFile))
            {
                string actual = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                if (!String.Equals(actual, release.PackageSha256, StringComparison.Ordinal)) throw new InvalidDataException("The application update checksum does not match. It was not installed.");
            }
        }

        internal static void ValidateArchive(string packageFile) { ReadArchive(packageFile, null); }
        internal static void ExtractArchive(string packageFile, string destination) { ReadArchive(packageFile, destination); }

        internal static void VerifyApplicationVersion(string packageFile, AppRelease release, string stage)
        {
            string inspection = Path.Combine(stage, ".inspect-" + Guid.NewGuid().ToString("N") + ".exe");
            try
            {
                using (ZipArchive archive = ZipFile.OpenRead(packageFile))
                {
                    ZipArchiveEntry entry = archive.GetEntry("Clip Downloader.exe");
                    if (entry == null || entry.Length < 1 || entry.Length > MaximumPackageBytes) throw new InvalidDataException("The application update executable is missing or too large.");
                    using (Stream input = entry.Open())
                    using (FileStream output = new FileStream(inspection, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        byte[] buffer = new byte[32768];
                        long total = 0;
                        int count;
                        while ((count = input.Read(buffer, 0, buffer.Length)) > 0) { total += count; if (total > entry.Length) throw new InvalidDataException("The application update executable exceeded its size."); output.Write(buffer, 0, count); }
                        if (total != entry.Length) throw new InvalidDataException("The application update executable is incomplete.");
                    }
                }
                Version found = ParseVersion(AssemblyName.GetAssemblyName(inspection).Version.ToString());
                if (found != ParseVersion(release.Version)) throw new InvalidDataException("The application update executable does not match the signed release version.");
            }
            finally { try { File.Delete(inspection); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
        }

        private static void ReadArchive(string packageFile, string destination)
        {
            HashSet<string> found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long total = 0;
            using (ZipArchive archive = ZipFile.OpenRead(packageFile))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (!FileNames.Contains(entry.FullName, StringComparer.Ordinal) || entry.FullName != entry.Name || !found.Add(entry.FullName)
                        || entry.Length < 1 || entry.Length > MaximumPackageBytes)
                        throw new InvalidDataException("The application update archive contains an unexpected file.");
                    total += entry.Length;
                    if (total > 50 * 1024 * 1024) throw new InvalidDataException("The expanded application update is too large.");
                    if (destination != null)
                    {
                        string target = Path.Combine(destination, entry.FullName);
                        using (Stream input = entry.Open())
                        using (FileStream output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        {
                            byte[] buffer = new byte[32768];
                            long actual = 0;
                            int count;
                            while ((count = input.Read(buffer, 0, buffer.Length)) > 0) { actual += count; if (actual > entry.Length) throw new InvalidDataException("An expanded update file exceeded its size."); output.Write(buffer, 0, count); }
                            if (actual != entry.Length) throw new InvalidDataException("An expanded update file is incomplete.");
                            output.Flush(true);
                        }
                    }
                }
            }
            if (found.Count != FileNames.Length) throw new InvalidDataException("The application update archive is missing required files.");
        }
    }
}
