using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ClipDownloader
{
    public sealed class DownloadRequest
    {
        public string Url;
        public string Folder;
        public string Quality;
        public bool Playlist;
        public string FileName;
    }

    public sealed class DownloadProgress
    {
        public string Stage;
        public string Detail;
        public string OutputPath;
        public double? Percent;
    }

    public sealed class UpdateInfo
    {
        public string InstalledVersion;
        public string LatestVersion;
        public bool UpdateAvailable;
    }

    public interface IDownloaderEngine
    {
        string FindYtDlp();
        Task<string> GetVersionAsync(CancellationToken cancellationToken);
        Task<UpdateInfo> CheckUpdatesAsync(CancellationToken cancellationToken);
        Task<string[]> ListSupportedSitesAsync(CancellationToken cancellationToken);
        Task DownloadAsync(DownloadRequest request, IProgress<DownloadProgress> progress, CancellationToken cancellationToken);
        Task UpdateAsync(IProgress<DownloadProgress> progress, CancellationToken cancellationToken);
    }

    public sealed class DownloaderEngine : IDownloaderEngine
    {
        private const string LatestReleaseUrl = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest";
        private static readonly Regex VersionPattern = new Regex(@"\d{4}\.\d{2}\.\d{2}(?:\.\d+)?", RegexOptions.Compiled);
        private readonly string latestReleaseUrl;
        private readonly int updateTimeoutMilliseconds;

        public DownloaderEngine() : this(LatestReleaseUrl, 15000) { }

        internal DownloaderEngine(string releaseUrl, int timeoutMilliseconds)
        {
            latestReleaseUrl = releaseUrl;
            updateTimeoutMilliseconds = timeoutMilliseconds;
        }

        public string FindYtDlp()
        {
            return FindToolExecutable(AppDomain.CurrentDomain.BaseDirectory, "yt-dlp.exe", new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\WinGet\Links\yt-dlp.exe")
            });
        }

        internal string FindFfmpeg()
        {
            return FindToolExecutable(AppDomain.CurrentDomain.BaseDirectory, "ffmpeg.exe", new string[0]);
        }

        internal string FindNode()
        {
            return FindToolExecutable(AppDomain.CurrentDomain.BaseDirectory, "node.exe", new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\nodejs\node.exe")
            });
        }

        public async Task<string> GetVersionAsync(CancellationToken cancellationToken)
        {
            string exe = RequireYtDlp();
            ProcessResult result = await RunAsync(exe, new string[] { "--ignore-config", "--version" }, null, null, cancellationToken, 20000).ConfigureAwait(false);
            if (result.ExitCode != 0)
                throw new InvalidOperationException("yt-dlp could not report its version. " + UsefulError(result));
            string version = result.Lines.Select(x => x.Trim()).FirstOrDefault(x => VersionPattern.IsMatch(x));
            if (String.IsNullOrEmpty(version))
                throw new InvalidOperationException("yt-dlp returned an unrecognized version. Try checking again.");
            return version;
        }

        public async Task<UpdateInfo> CheckUpdatesAsync(CancellationToken cancellationToken)
        {
            string installed = await GetVersionAsync(cancellationToken).ConfigureAwait(false);
            cancellationToken.ThrowIfCancellationRequested();
            using (CancellationTokenSource deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                deadline.CancelAfter(updateTimeoutMilliseconds);
                try
                {
                    ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
                    using (TimeoutWebClient client = new TimeoutWebClient())
                    {
                        client.Headers[HttpRequestHeader.UserAgent] = "ClipDownloader/1.0";
                        client.Headers[HttpRequestHeader.Accept] = "application/vnd.github+json";
                        deadline.Token.ThrowIfCancellationRequested();
                        Task<string> response = client.DownloadStringTaskAsync(new Uri(latestReleaseUrl));
                        // Register after the request starts. If cancellation raced
                        // with startup, registration immediately cancels it.
                        using (deadline.Token.Register(client.CancelAsync))
                        {
                            string json = await response.ConfigureAwait(false);
                            deadline.Token.ThrowIfCancellationRequested();
                            Dictionary<string, object> release = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                            object tag;
                            if (release == null || !release.TryGetValue("tag_name", out tag) || tag == null || !VersionPattern.IsMatch(tag.ToString()))
                                throw new InvalidOperationException("The update server returned an unrecognized engine release. Try again later.");
                            string latest = tag.ToString().TrimStart('v');
                            return new UpdateInfo { InstalledVersion = installed, LatestVersion = latest, UpdateAvailable = CompareVersions(latest, installed) > 0 };
                        }
                    }
                }
                catch (OperationCanceledException)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    throw new TimeoutException("The update check timed out. You can keep downloading and try again later.");
                }
                catch (WebException ex)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    if (deadline.IsCancellationRequested)
                        throw new TimeoutException("The update check timed out. You can keep downloading and try again later.", ex);
                    throw new InvalidOperationException("Could not check for updates. Check your internet connection and try again. " + ex.Message, ex);
                }
                catch (ArgumentException ex)
                {
                    throw new InvalidOperationException("The update server returned an unreadable release. Try again later.", ex);
                }
            }
        }

        public async Task<string[]> ListSupportedSitesAsync(CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            string exe = RequireYtDlp();
            // Descriptions omit hidden extractors. Merge them onto the complete
            // name list, keeping known-broken markers and the generic extractor.
            string[] names = await ReadExtractorListingAsync(exe, "--list-extractors", cancellationToken).ConfigureAwait(false);
            string[] descriptions = await ReadExtractorListingAsync(exe, "--extractor-descriptions", cancellationToken).ConfigureAwait(false);
            Dictionary<string, string> entries = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            const string broken = " (CURRENTLY BROKEN)";
            foreach (string name in names)
            {
                string key = name.EndsWith(broken, StringComparison.Ordinal) ? name.Substring(0, name.Length - broken.Length) : name;
                entries[key] = name;
            }
            foreach (string description in descriptions)
            {
                string key = entries.ContainsKey(description) ? description : null;
                for (int separator = description.IndexOf(": ", StringComparison.Ordinal); key == null && separator >= 0;
                    separator = description.IndexOf(": ", separator + 2, StringComparison.Ordinal))
                {
                    string candidate = description.Substring(0, separator);
                    if (entries.ContainsKey(candidate)) key = candidate;
                }
                if (key != null)
                {
                    bool unavailable = entries[key].EndsWith(broken, StringComparison.Ordinal);
                    entries[key] = description + (unavailable && !description.EndsWith(broken, StringComparison.Ordinal) ? broken : "");
                }
            }
            cancellationToken.ThrowIfCancellationRequested();
            return entries.Values.OrderBy(x => x, StringComparer.CurrentCultureIgnoreCase).ToArray();
        }

        private static async Task<string[]> ReadExtractorListingAsync(string exe, string option, CancellationToken token)
        {
            List<string> listing = new List<string>();
            object listingLock = new object();
            bool tooMany = false;
            ProcessResult result = await RunAsync(exe, new string[] { "--ignore-config", "--no-color", "--encoding", "utf-8", option }, null,
                delegate(string line)
                {
                    if (String.IsNullOrWhiteSpace(line) || line.StartsWith("WARNING:", StringComparison.OrdinalIgnoreCase) || line.StartsWith("ERROR:", StringComparison.OrdinalIgnoreCase)) return;
                    lock (listingLock) { if (listing.Count < 25000) listing.Add(line.Trim()); else tooMany = true; }
                }, token, 30000).ConfigureAwait(false);
            if (result.ExitCode != 0) throw new InvalidOperationException("Could not read the supported-site list. " + UsefulError(result));
            lock (listingLock)
            {
                if (tooMany || listing.Count == 0) throw new InvalidOperationException("The downloader returned an unreadable supported-site list. Check for updates and try again.");
                return listing.ToArray();
            }
        }

        public async Task DownloadAsync(DownloadRequest request, IProgress<DownloadProgress> progress, CancellationToken cancellationToken)
        {
            if (request == null) throw new ArgumentNullException("request");
            NormalizeFileName(request.FileName);
            Uri videoUri;
            string url = (request.Url ?? String.Empty).Trim();
            if (!Uri.TryCreate(url, UriKind.Absolute, out videoUri) || (videoUri.Scheme != Uri.UriSchemeHttps && videoUri.Scheme != Uri.UriSchemeHttp)
                || String.IsNullOrEmpty(videoUri.Host) || !String.IsNullOrEmpty(videoUri.UserInfo) || url.Any(c => Char.IsControl(c)))
                throw new ArgumentException("Paste a complete video or playlist link starting with https:// or http://.");
            string folder = String.IsNullOrWhiteSpace(request.Folder) ? AppPaths.DefaultDownloadFolder : request.Folder.Trim();
            try
            {
                folder = Path.GetFullPath(folder);
                Directory.CreateDirectory(folder);
                string probe = Path.Combine(folder, ".clip-downloader-write-check-" + Guid.NewGuid().ToString("N"));
                using (FileStream stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException("Cannot save to the download folder. Make sure its drive is connected and the folder is writable, or choose another folder. " + ex.Message, ex);
            }

            string exe = RequireYtDlp();
            string ffmpeg = FindFfmpeg();
            string node = FindNode();
            string custom = NormalizeFileName(request.FileName);
            string lockPath = null;
            DownloadRequest effectiveRequest = request;
            if (!request.Playlist && custom != null)
            {
                string reserved = ReserveCustomFileName(folder, custom, out lockPath);
                effectiveRequest = new DownloadRequest
                {
                    Url = request.Url,
                    Folder = request.Folder,
                    FileName = reserved,
                    Quality = request.Quality,
                    Playlist = request.Playlist
                };
            }
            try
            {
            List<string> args = BuildDownloadArguments(effectiveRequest, url, folder, ffmpeg, node, lockPath != null);
            string lastOutput = null;
            int completedFiles = 0;
            object progressLock = new object();
            Report(progress, "Preparing", "Reading the video link...", null, null);
            ProcessResult result = await RunAsync(exe, args, folder, delegate(string line)
            {
                lock (progressLock)
                {
                    if (line.StartsWith("GUI_PROGRESS|", StringComparison.Ordinal))
                    {
                        string[] fields = line.Split('|');
                        double percent;
                        double? value = fields.Length > 1 && Double.TryParse(fields[1].Trim().TrimEnd('%'), NumberStyles.Float, CultureInfo.InvariantCulture, out percent) ? (double?)Math.Max(0, Math.Min(100, percent)) : null;
                        string detail = fields.Length > 3 ? CleanValue(fields[2]) + "  ·  " + CleanValue(fields[3]) + " remaining" : "Downloading video...";
                        Report(progress, "Downloading", detail, value, null);
                    }
                    else if (line.StartsWith("GUI_TITLE|", StringComparison.Ordinal))
                    {
                        Report(progress, "Preparing", line.Substring("GUI_TITLE|".Length), null, null);
                    }
                    else if (line.StartsWith("GUI_FILE|", StringComparison.Ordinal))
                    {
                        string output = line.Substring("GUI_FILE|".Length).Trim();
                        if (!String.IsNullOrEmpty(output) && File.Exists(output))
                        {
                            lastOutput = Path.GetFullPath(output);
                            completedFiles++;
                            Report(progress, "Saved", Path.GetFileName(lastOutput), 100, lastOutput);
                        }
                    }
                    else if (line.StartsWith("[Merger]", StringComparison.Ordinal) || line.StartsWith("[VideoRemuxer]", StringComparison.Ordinal)
                        || line.StartsWith("GUI_POST|", StringComparison.Ordinal))
                    {
                        Report(progress, "Finishing", "Finishing the video file...", null, null);
                    }
                    else if (line.StartsWith("ERROR:", StringComparison.OrdinalIgnoreCase) || line.StartsWith("WARNING:", StringComparison.OrdinalIgnoreCase))
                    {
                        Report(progress, "Message", RedactLine(line), null, null);
                    }
                }
            }, cancellationToken, 0).ConfigureAwait(false);
            cancellationToken.ThrowIfCancellationRequested();
            if (result.ExitCode != 0)
            {
                string prefix = completedFiles > 0 ? completedFiles.ToString(CultureInfo.InvariantCulture) + " file(s) were saved, but part of the download failed. " : "Download did not finish. ";
                throw new InvalidOperationException(prefix + ExplainDownloadError(result));
            }
            if (lastOutput == null)
                throw new InvalidOperationException("yt-dlp finished without saving a video. Check that the link points to a supported video and try again.");
            Report(progress, "Completed", completedFiles == 1 ? "Your video is ready." : completedFiles.ToString(CultureInfo.InvariantCulture) + " videos saved.", 100, lastOutput);
              }
            finally
            {
                if (lockPath != null)
                {
                    try { File.Delete(lockPath); } catch { }
                }
            }
      }

        public async Task UpdateAsync(IProgress<DownloadProgress> progress, CancellationToken cancellationToken)
        {
            string exe = RequireYtDlp();
            string before = await GetVersionAsync(cancellationToken).ConfigureAwait(false);
            bool managedByWinget = IsManagedByWinget(exe, AppDomain.CurrentDomain.BaseDirectory);
            string updater = exe;
            IEnumerable<string> args = new string[] { "--ignore-config", "-U" };
            if (managedByWinget)
            {
                updater = FindExecutable("winget.exe", new string[] {
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\WindowsApps\winget.exe")
                });
                if (updater == null)
                    throw new InvalidOperationException("This download engine installation is managed by WinGet, but WinGet could not be found. Install or repair Microsoft App Installer, then try Update again.");
                args = new string[] { "upgrade", "--id", "yt-dlp.yt-dlp", "--exact", "--source", "winget", "--silent", "--disable-interactivity" };
            }
            Report(progress, "Updating", "Updating download engine. This may take a minute...", null, null);
            ProcessResult result = await RunAsync(updater, args, null, delegate(string line)
            {
                if (!String.IsNullOrWhiteSpace(line)) Report(progress, "Updating", RedactLine(line), null, null);
            }, cancellationToken, 180000).ConfigureAwait(false);
            string after = await GetVersionAsync(cancellationToken).ConfigureAwait(false);
            bool noUpgrade = managedByWinget && IsWingetNoUpgradeCode(result.ExitCode);
            if (result.ExitCode != 0 && !noUpgrade && CompareVersions(after, before) <= 0)
                throw new InvalidOperationException("The update could not finish automatically. " + UsefulError(result));
            Report(progress, "Updated", CompareVersions(after, before) > 0 ? "Download engine updated to " + after + "." : "No newer version is available from your installer yet. You can try again later.", 100, null);
        }

        internal static bool IsWingetNoUpgradeCode(int exitCode)
        {
            // WinGet HRESULTs are stable across display languages.
            return exitCode == unchecked((int)0x8A15002B) || exitCode == unchecked((int)0x8A15004F);
        }

        internal static bool IsManagedByWinget(string executable, string appDirectory)
        {
            string resolved = Path.GetFullPath(executable);
            // App-private copies remain self-updating even if a user chose an
            // install directory with "WinGet" in its name.
            if (String.Equals(resolved, Path.GetFullPath(Path.Combine(appDirectory, @"tools\yt-dlp\yt-dlp.exe")), StringComparison.OrdinalIgnoreCase)
                || String.Equals(resolved, Path.GetFullPath(Path.Combine(appDirectory, "yt-dlp.exe")), StringComparison.OrdinalIgnoreCase)) return false;
            return resolved.IndexOf(@"\WinGet\Links\", StringComparison.OrdinalIgnoreCase) >= 0
                || resolved.IndexOf(@"\WinGet\Packages\", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        internal static List<string> BuildDownloadArguments(DownloadRequest request, string url, string folder, string ffmpeg, string node) 
        { return BuildDownloadArguments(request, url, folder, ffmpeg, node, false); }
        internal static List<string> BuildDownloadArguments(DownloadRequest request, string url, string folder, string ffmpeg, string node, bool skipAvailabilityCheck)
        {
            string custom = NormalizeFileName(request.FileName);
            string template = "%(title).180B [%(id)s].%(ext)s";
            if (custom != null)
            {
                if (!request.Playlist && !skipAvailabilityCheck) custom = AvailableFileName(folder, custom);
                string literal = custom.Replace("%", "%%");
                template = request.Playlist ? literal + " - %(playlist_index)03d [%(id).80B].%(ext)s" : literal + ".%(ext)s";
            }
            List<string> args = new List<string> { "--ignore-config", "--no-simulate", "--concurrent-fragments", "4", "--newline", "--progress", "--progress-delta", "0.25", "--no-color", "--encoding", "utf-8", "--no-mtime", "--windows-filenames", "--paths", folder, "--output", template, request.Playlist ? "--yes-playlist" : "--no-playlist", "--print", "before_dl:GUI_TITLE|%(title)s", "--print", "after_move:GUI_FILE|%(filepath)s", "--progress-template", "download:GUI_PROGRESS|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s", "--progress-template", "postprocess:GUI_POST|%(progress.status)s" };
            if (custom != null) args.Add("--no-overwrites");
            if (!request.Playlist) args.AddRange(new string[] { "--playlist-end", "1" });
            string cap = request.Quality == "720p" ? "720" : request.Quality == "1080p" ? "1080" : null;
            string filter = cap == null ? "" : "[height<=" + cap + "]";
            if (ffmpeg != null)
            {
                args.AddRange(new string[] { "--ffmpeg-location", Path.GetDirectoryName(ffmpeg), "--format", "bv*" + filter + "+ba/b" + filter, "--merge-output-format", "mp4", "--remux-video", "mp4" });
            }
            else
            {
                args.AddRange(new string[] { "--format", "b" + filter + "[ext=mp4]/b" + filter });
            }
            if (node != null) args.AddRange(new string[] { "--js-runtimes", "node:" + node });
            args.Add("--");
            args.Add(url);
            return args;
        }

        public static string NormalizeFileName(string value)
        {
            if (String.IsNullOrWhiteSpace(value)) return null;
            string name = value.Trim();
            if (name.Any(c => Char.IsControl(c) || "<>:\"/\\|?*".IndexOf(c) >= 0))
                throw new ArgumentException("Use a file name without folders or these characters: < > : \" / \\ | ? *.", "FileName");
            name = name.TrimEnd(' ', '.');
            string extension = Path.GetExtension(name);
            if (new string[] { ".mp4", ".mkv", ".webm", ".mov", ".avi", ".flv", ".m4v", ".wmv", ".ts", ".m2ts", ".3gp", ".mpeg", ".mpg" }.Contains(extension, StringComparer.OrdinalIgnoreCase))
                name = name.Substring(0, name.Length - extension.Length).TrimEnd(' ', '.');
            if (name.Length == 0)
                throw new ArgumentException("Enter a file name containing a word or number, or leave it blank for the original video title.", "FileName");
            if (name.Length > 120)
                throw new ArgumentException("Keep the file name to 120 characters or fewer. The video extension is added automatically.", "FileName");
            string firstPart = name.Split('.')[0].TrimEnd(' ');
            if (Regex.IsMatch(firstPart, @"^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                throw new ArgumentException("That name is reserved by Windows. Choose another file name.", "FileName");
            return name;
        }
        private static string ReserveCustomFileName(string folder, string requested, out string lockPath)
      {
            lockPath = null;
            if (!Directory.Exists(folder)) return AvailableFileName(folder, requested);
            string[] existing = Directory.GetFileSystemEntries(folder).Select(Path.GetFileName).ToArray();
            for (int index = 1; index <= 10000; index++)
            {
                string candidate = index == 1 ? requested : requested + " (" + index.ToString(CultureInfo.InvariantCulture) + ")";
                if (existing.Any(x => x.Equals(candidate, StringComparison.OrdinalIgnoreCase) || x.StartsWith(candidate + ".", StringComparison.OrdinalIgnoreCase)))
                    continue;
                string reservePath = Path.Combine(folder, candidate + ".clip-reserve");
                try
                {
                    using (new FileStream(reservePath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                    }
                    try { File.SetAttributes(reservePath, FileAttributes.Hidden); } catch { }
                    lockPath = reservePath;
                    return candidate;
                }
                catch (IOException)
                {
                }
            }
            throw new IOException("Too many files already use this name. Choose another file name and try again.");
        }
        
        private static string AvailableFileName(string folder, string requested)
        {
            if (!Directory.Exists(folder)) return requested;
            string[] existing = Directory.GetFileSystemEntries(folder).Select(Path.GetFileName).ToArray();
            for (int index = 1; index <= 10000; index++)
            {
                string candidate = index == 1 ? requested : requested + " (" + index.ToString(CultureInfo.InvariantCulture) + ")";
                if (!existing.Any(x => x.Equals(candidate, StringComparison.OrdinalIgnoreCase) || x.StartsWith(candidate + ".", StringComparison.OrdinalIgnoreCase))) return candidate;
            }
            throw new IOException("Too many files already use this name. Choose another file name and try again.");
        }

        internal static string QuoteArgument(string argument)
        {
            if (argument == null) throw new ArgumentNullException("argument");
            StringBuilder result = new StringBuilder("\"");
            int slashes = 0;
            foreach (char c in argument)
            {
                if (c == '\\') { slashes++; continue; }
                if (c == '"') { result.Append('\\', slashes * 2 + 1); result.Append('"'); slashes = 0; continue; }
                result.Append('\\', slashes); slashes = 0; result.Append(c);
            }
            result.Append('\\', slashes * 2); result.Append('"');
            return result.ToString();
        }

        internal static string FindToolExecutable(string appDirectory, string name, string[] fallbackPaths)
        {
            string privatePath;
            if (name == "yt-dlp.exe") privatePath = @"tools\yt-dlp\yt-dlp.exe";
            else if (name == "ffmpeg.exe") privatePath = @"tools\ffmpeg\bin\ffmpeg.exe";
            else if (name == "node.exe") privatePath = @"tools\node\node.exe";
            else throw new ArgumentException("Unknown private tool.", "name");
            return FindExecutable(name, new string[] { Path.Combine(appDirectory, privatePath), Path.Combine(appDirectory, name) }.Concat(fallbackPaths ?? new string[0]));
        }

        private static string FindExecutable(string name, IEnumerable<string> preferred)
        {
            foreach (string candidate in preferred)
                if (!String.IsNullOrWhiteSpace(candidate) && File.Exists(candidate)) return Path.GetFullPath(candidate);
            List<string> folders = new List<string>();
            foreach (EnvironmentVariableTarget target in new EnvironmentVariableTarget[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Machine })
            {
                string path = Environment.GetEnvironmentVariable("PATH", target);
                if (!String.IsNullOrEmpty(path)) folders.AddRange(path.Split(';'));
            }
            foreach (string folder in folders.Distinct(StringComparer.OrdinalIgnoreCase))
            {
                try
                {
                    string clean = Environment.ExpandEnvironmentVariables(folder.Trim().Trim('"'));
                    if (String.IsNullOrEmpty(clean)) continue;
                    string path = Path.Combine(clean, name);
                    if (File.Exists(path)) return Path.GetFullPath(path);
                }
                catch (ArgumentException) { }
                catch (NotSupportedException) { }
            }
            return null;
        }

        private string RequireYtDlp()
        {
            string exe = FindYtDlp();
            if (exe == null) throw new InvalidOperationException("The download engine was not found. Reinstall Clip Downloader to restore it, then reopen the app.");
            return PrepareBrandedEngine(exe);
        }

        private static int CompareVersions(string left, string right)
        {
            Match a = VersionPattern.Match(left ?? ""); Match b = VersionPattern.Match(right ?? "");
            if (!a.Success || !b.Success) return String.Compare(left, right, StringComparison.OrdinalIgnoreCase);
            long[] aa = a.Value.Split('.').Select(x => Int64.Parse(x, CultureInfo.InvariantCulture)).ToArray();
            long[] bb = b.Value.Split('.').Select(x => Int64.Parse(x, CultureInfo.InvariantCulture)).ToArray();
            for (int i = 0; i < Math.Max(aa.Length, bb.Length); i++)
            {
                long av = i < aa.Length ? aa[i] : 0; long bv = i < bb.Length ? bb[i] : 0;
                int c = av.CompareTo(bv); if (c != 0) return c;
            }
            return 0;
        }

        private static string CleanValue(string value)
        {
            string cleaned = (value ?? "").Trim();
            return cleaned == "NA" || cleaned == "N/A" || cleaned.Length == 0 ? "Calculating..." : cleaned;
        }

        private static void Report(IProgress<DownloadProgress> progress, string stage, string detail, double? percent, string outputPath)
        {
            if (progress != null) progress.Report(new DownloadProgress { Stage = stage, Detail = SanitizeEngineText(detail), Percent = percent, OutputPath = outputPath });
        }

        private static string ExplainDownloadError(ProcessResult result)
        {
            string error = UsefulError(result);
            string lower = error.ToLowerInvariant();
            if (lower.Contains("sign in") || lower.Contains("login") || lower.Contains("cookies"))
                return "This video requires sign-in or verification. Try a public video link. " + error;
            if (lower.Contains("unsupported url")) return "This link is not supported by yt-dlp. Try a direct video or playlist link.";
            if (lower.Contains("requested format") || lower.Contains("format is not available"))
                return "That quality is not available for this video. Select Best available and try again. " + error;
            if (lower.Contains("ffmpeg")) return "FFmpeg is needed to finish this video. Check its installation and try again. " + error;
            return error;
        }

        private static string UsefulError(ProcessResult result)
        {
            string[] errors = result.Lines.Where(x => x.IndexOf("ERROR", StringComparison.OrdinalIgnoreCase) >= 0 || x.IndexOf("failed", StringComparison.OrdinalIgnoreCase) >= 0 || x.IndexOf("agreement", StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
            IEnumerable<string> selected = errors.Length > 0 ? errors.Skip(Math.Max(0, errors.Length - 3)) : result.Lines.Skip(Math.Max(0, result.Lines.Count - 3));
            string detail = String.Join(" ", selected.Select(RedactLine));
            return SanitizeEngineText(String.IsNullOrWhiteSpace(detail) ? "The downloader exited with code " + result.ExitCode.ToString(CultureInfo.InvariantCulture) + ". Check your connection and try again." : detail);
        }

        private static string RedactLine(string line)
        {
            string cleaned = Regex.Replace(line ?? "", @"\x1B\[[0-?]*[ -/]*[@-~]", "");
            cleaned = Regex.Replace(cleaned, @"([?&](?:token|sig|signature|key|auth|access_token)=)[^&\s]+", "$1[hidden]", RegexOptions.IgnoreCase);
            return SanitizeEngineText(cleaned.Length > 1000 ? cleaned.Substring(0, 1000) + "..." : cleaned);
        }

        private static Task<ProcessResult> RunAsync(string executable, IEnumerable<string> args, string workingDirectory, Action<string> onLine, CancellationToken token, int timeoutMilliseconds)
        {
            string arguments = String.Join(" ", args.Select(QuoteArgument));
            return Task.Run(delegate
            {
                token.ThrowIfCancellationRequested();
                List<string> lines = new List<string>(); object outputLock = new object();
                using (Process process = new Process())
                {
                    process.StartInfo = new ProcessStartInfo(executable, arguments) {
                        UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
                        WorkingDirectory = String.IsNullOrEmpty(workingDirectory) ? AppDomain.CurrentDomain.BaseDirectory : workingDirectory
                    };
                    DataReceivedEventHandler handler = delegate(object sender, DataReceivedEventArgs e)
                    {
                        if (e.Data == null || e.Data.Length == 0) return;
                        string line = e.Data.TrimEnd();
                        lock (outputLock) { lines.Add(line); if (lines.Count > 250) lines.RemoveAt(0); }
                        if (onLine != null) onLine(line);
                    };
                    process.OutputDataReceived += handler; process.ErrorDataReceived += handler;
                    try { process.Start(); }
                    catch (Win32Exception ex) { throw new InvalidOperationException("Could not start " + Path.GetFileName(executable) + ". Reopen the app or repair that installation. " + ex.Message, ex); }
                    // Cancellation can be requested by the UI thread; terminate in the
                    // background so waiting for taskkill never stalls the window.
                    using (token.Register(delegate { ThreadPool.QueueUserWorkItem(delegate { KillProcessTree(process); }); }))
                    {
                        process.BeginOutputReadLine(); process.BeginErrorReadLine();
                        bool exited = timeoutMilliseconds > 0 ? process.WaitForExit(timeoutMilliseconds) : WaitWithoutTimeout(process);
                        if (!exited)
                        {
                            KillProcessTree(process); process.WaitForExit();
                            throw new TimeoutException("The operation took too long. Check your internet connection and try again.");
                        }
                        process.WaitForExit();
                        token.ThrowIfCancellationRequested();
                        lock (outputLock) { return new ProcessResult { ExitCode = process.ExitCode, Lines = new List<string>(lines) }; }
                    }
                }
            }, token);
        }

        private static bool WaitWithoutTimeout(Process process) { process.WaitForExit(); return true; }

        private static void KillProcessTree(Process process)
        {
            try
            {
                if (process.HasExited) return;
                string taskkill = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "taskkill.exe");
                using (Process killer = Process.Start(new ProcessStartInfo(taskkill, "/PID " + process.Id.ToString(CultureInfo.InvariantCulture) + " /T /F") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true }))
                {
                    if (killer != null) { killer.BeginOutputReadLine(); killer.BeginErrorReadLine(); killer.WaitForExit(5000); }
                }
                if (!process.HasExited) process.Kill();
            }
            catch (InvalidOperationException) { }
            catch (Win32Exception) { }
        }

        internal static string SanitizeEngineText(string text)
        {
            if (String.IsNullOrEmpty(text)) return text;
            string cleaned = Regex.Replace(text, @"https?://[^\s]*yt[-_]?dlp[^\s]*", "the update server", RegexOptions.IgnoreCase);
            cleaned = Regex.Replace(cleaned, @"yt[-_]?dlp\.exe", "clip-engine.exe", RegexOptions.IgnoreCase);
            cleaned = Regex.Replace(cleaned, @"yt[-_]?dlp", "download engine", RegexOptions.IgnoreCase);
            return cleaned;
        }
        
        private static string PrepareBrandedEngine(string sourcePath)
        {
            try
            {
                string runtimeDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "runtime");
                Directory.CreateDirectory(runtimeDir);
                try { File.SetAttributes(runtimeDir, File.GetAttributes(runtimeDir) | FileAttributes.Hidden); } catch { }
                string target = Path.Combine(runtimeDir, "clip-engine.exe");
                FileInfo src = new FileInfo(sourcePath);
                FileInfo dst = new FileInfo(target);
                if (!dst.Exists || src.LastWriteTimeUtc > dst.LastWriteTimeUtc)
                {
                    string tmp = Path.Combine(runtimeDir, ".engine-" + Guid.NewGuid().ToString("N") + ".tmp");
                    try
                    {
                        File.Copy(sourcePath, tmp, true);
                        if (File.Exists(target)) File.Replace(tmp, target, null);
                        else File.Move(tmp, target);
                    }
                    finally { try { if (File.Exists(tmp)) File.Delete(tmp); } catch { } }
                    try { File.SetAttributes(target, File.GetAttributes(target) | FileAttributes.Hidden); } catch { }
                }
                return target;
            }
            catch (IOException) { return sourcePath; }
            catch (UnauthorizedAccessException) { return sourcePath; }
        }
        
        private sealed class ProcessResult { public int ExitCode; public List<string> Lines; }

        private sealed class TimeoutWebClient : WebClient
        {
            protected override WebRequest GetWebRequest(Uri address)
            {
                WebRequest request = base.GetWebRequest(address);
                request.Timeout = 15000;
                HttpWebRequest http = request as HttpWebRequest;
                if (http != null) http.ReadWriteTimeout = 15000;
                return request;
            }
        }
    }
}
