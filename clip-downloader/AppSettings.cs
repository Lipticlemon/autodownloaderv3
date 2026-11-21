using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ClipDownloader
{
    public sealed class AppSettings
    {
        public bool AutoUpdate = true;
        public bool AutoUpdateApp = true;
        public string LastAutoAttemptVersion;
        public DateTime LastAutoAttemptUtc;
        public string LastAppAttemptVersion;
        public DateTime LastAppAttemptUtc;
        public string LoadWarning;
        public string DownloadFolder;
        public string[] FolderSlots = new string[5];
        public string[] FolderSlotNames = DefaultSlotNames();
        public int SelectedFolderSlot;
        public int QualityIndex;
        public int CloudDirtyMask;

        public static AppSettings Load(string filePath)
        {
            AppSettings defaults = new AppSettings();
            try
            {
                if (String.IsNullOrWhiteSpace(filePath)) throw new ArgumentException("No settings file was specified.");
                if (!File.Exists(filePath)) return defaults;
                if (new FileInfo(filePath).Length > 65536) throw new InvalidDataException("The settings file is too large.");
                JavaScriptSerializer serializer = new JavaScriptSerializer { MaxJsonLength = 65536 };
                Dictionary<string, object> data = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(filePath, Encoding.UTF8));
                if (data == null) throw new InvalidDataException("The settings file is empty.");
                object value;
                if (data.TryGetValue("version", out value) && (!(value is int) || (int)value != 1))
                    throw new InvalidDataException("The settings file has an unsupported version.");
                AppSettings settings = new AppSettings();
                if (data.TryGetValue("qualityIndex", out value) && value is int && (int)value >= 0 && (int)value <= 2)
                    settings.QualityIndex = (int)value;
                if (data.TryGetValue("cloudDirtyMask", out value) && value is int && (int)value >= 0 && (int)value <= 63)
                    settings.CloudDirtyMask = (int)value;
                if (data.TryGetValue("autoUpdate", out value))
                {
                    if (!(value is bool)) throw new InvalidDataException("The automatic-update setting is invalid.");
                    settings.AutoUpdate = (bool)value;
                }
                if (data.TryGetValue("autoUpdateApp", out value))
                {
                    if (!(value is bool)) throw new InvalidDataException("The application-update setting is invalid.");
                    settings.AutoUpdateApp = (bool)value;
                }
                if (data.TryGetValue("lastAppAttemptVersion", out value) && value != null)
                {
                    if (!(value is string)) throw new InvalidDataException("The saved application update version is invalid.");
                    settings.LastAppAttemptVersion = ((string)value).Trim();
                }
                if (data.TryGetValue("lastAppAttemptUtc", out value) && value != null)
                {
                    DateTime parsed;
                    if (!(value is string) || !DateTime.TryParseExact((string)value, "O", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out parsed))
                        throw new InvalidDataException("The saved application update time is invalid.");
                    settings.LastAppAttemptUtc = AsUtc(parsed);
                }
                if (!String.IsNullOrWhiteSpace(settings.LastAppAttemptVersion) && settings.LastAppAttemptUtc == DateTime.MinValue)
                    throw new InvalidDataException("The saved application update time is missing.");
                if (data.TryGetValue("downloadFolder", out value) && value != null)
                {
                    if (!(value is string)) throw new InvalidDataException("The saved download folder is invalid.");
                    settings.DownloadFolder = NormalizeDownloadFolder((string)value);
                }
                if (data.TryGetValue("folderSlots", out value))
                {
                    System.Collections.IList list = value as System.Collections.IList;
                    if (list == null || list.Count != 5) throw new InvalidDataException("The saved folder slots are invalid.");
                    for (int i = 0; i < 5; i++)
                    {
                        if (list[i] != null && !(list[i] is string)) throw new InvalidDataException("A saved folder slot is invalid.");
                        settings.FolderSlots[i] = NormalizeDownloadFolder((string)list[i]);
                    }
                    if (data.TryGetValue("selectedFolderSlot", out value))
                    {
                        if (!(value is int) || (int)value < 0 || (int)value >= 5) throw new InvalidDataException("The selected folder slot is invalid.");
                        settings.SelectedFolderSlot = (int)value;
                    }
                    settings.DownloadFolder = settings.FolderSlots[settings.SelectedFolderSlot];
                }
                else settings.FolderSlots[0] = settings.DownloadFolder;
                if (data.TryGetValue("folderSlotNames", out value))
                {
                    System.Collections.IList names = value as System.Collections.IList;
                    if (names != null && names.Count == 5)
                        for (int i = 0; i < 5; i++)
                        {
                            string candidate = names[i] as string;
                            if (IsValidSlotName(candidate)) settings.FolderSlotNames[i] = candidate.Trim();
                        }
                }
                if (data.TryGetValue("lastAutoAttemptVersion", out value) && value != null)
                {
                    if (!(value is string)) throw new InvalidDataException("The saved update version is invalid.");
                    settings.LastAutoAttemptVersion = ((string)value).Trim();
                }
                if (data.TryGetValue("lastAutoAttemptUtc", out value) && value != null)
                {
                    DateTime parsed;
                    if (!(value is string) || !DateTime.TryParseExact((string)value, "O", CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out parsed))
                        throw new InvalidDataException("The saved update time is invalid.");
                    settings.LastAutoAttemptUtc = AsUtc(parsed);
                }
                if (!String.IsNullOrWhiteSpace(settings.LastAutoAttemptVersion) && settings.LastAutoAttemptUtc == DateTime.MinValue)
                    throw new InvalidDataException("The saved update time is missing.");
                return settings;
            }
            catch (Exception ex)
            {
                if (!(ex is IOException) && !(ex is InvalidDataException) && !(ex is UnauthorizedAccessException) && !(ex is ArgumentException) && !(ex is InvalidOperationException) && !(ex is System.Security.SecurityException)) throw;
                defaults.LoadWarning = "Saved settings could not be read; automatic updates use the default setting (on). " + ex.Message;
                return defaults;
            }
        }

        public void Save(string filePath)
        {
            if (String.IsNullOrWhiteSpace(filePath)) throw new ArgumentException("No settings file was specified.", "filePath");
            string target = Path.GetFullPath(filePath);
            string downloadFolder = NormalizeDownloadFolder(DownloadFolder);
            if (FolderSlots == null || FolderSlots.Length != 5 || SelectedFolderSlot < 0 || SelectedFolderSlot >= 5) throw new InvalidDataException("Folder slots are invalid.");
            string[] savedSlots = new string[5];
            for (int i = 0; i < 5; i++) savedSlots[i] = NormalizeDownloadFolder(FolderSlots[i]);
            if (FolderSlotNames == null || FolderSlotNames.Length != 5) throw new InvalidDataException("Folder slot names are invalid.");
            string[] savedNames = new string[5];
            for (int i = 0; i < 5; i++) { if (!IsValidSlotName(FolderSlotNames[i])) throw new InvalidDataException("Folder slot names must contain 1 to 40 characters and no control characters."); savedNames[i] = FolderSlotNames[i].Trim(); }
            savedSlots[SelectedFolderSlot] = downloadFolder;
            string directory = Path.GetDirectoryName(target);
            Directory.CreateDirectory(directory);
            Dictionary<string, object> data = new Dictionary<string, object> {
                { "version", 1 },
                { "autoUpdate", AutoUpdate },
                { "autoUpdateApp", AutoUpdateApp },
                { "downloadFolder", downloadFolder },
                { "folderSlots", savedSlots },
                { "folderSlotNames", savedNames },
                { "selectedFolderSlot", SelectedFolderSlot },
                { "qualityIndex", QualityIndex >= 0 && QualityIndex <= 2 ? QualityIndex : 0 },
                { "cloudDirtyMask", CloudDirtyMask & 63 },
                { "lastAutoAttemptVersion", String.IsNullOrWhiteSpace(LastAutoAttemptVersion) ? null : LastAutoAttemptVersion.Trim() },
                { "lastAutoAttemptUtc", LastAutoAttemptUtc == DateTime.MinValue ? null : AsUtc(LastAutoAttemptUtc).ToString("O", CultureInfo.InvariantCulture) },
                { "lastAppAttemptVersion", String.IsNullOrWhiteSpace(LastAppAttemptVersion) ? null : LastAppAttemptVersion.Trim() },
                { "lastAppAttemptUtc", LastAppAttemptUtc == DateTime.MinValue ? null : AsUtc(LastAppAttemptUtc).ToString("O", CultureInfo.InvariantCulture) }
            };
            string temporary = Path.Combine(directory, ".clip-settings-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                byte[] bytes = new UTF8Encoding(false).GetBytes(new JavaScriptSerializer().Serialize(data));
                using (FileStream stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    stream.Write(bytes, 0, bytes.Length);
                    stream.Flush(true);
                }
                if (File.Exists(target)) File.Replace(temporary, target, null);
                else File.Move(temporary, target);
            }
            finally
            {
                try { if (File.Exists(temporary)) File.Delete(temporary); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }

        public bool CanAutoAttempt(string version, DateTime utcNow)
        {
            if (!AutoUpdate || String.IsNullOrWhiteSpace(version)) return false;
            if (!String.Equals(version.Trim(), LastAutoAttemptVersion, StringComparison.OrdinalIgnoreCase)) return true;
            if (LastAutoAttemptUtc == DateTime.MinValue) return true;
            // A clock moving backwards must not cause an immediate retry loop.
            return AsUtc(utcNow) - AsUtc(LastAutoAttemptUtc) >= TimeSpan.FromHours(6);
        }

        public bool CanAutoAppAttempt(string version, DateTime utcNow)
        {
            if (!AutoUpdateApp || String.IsNullOrWhiteSpace(version)) return false;
            if (!String.Equals(version.Trim(), LastAppAttemptVersion, StringComparison.OrdinalIgnoreCase)) return true;
            return LastAppAttemptUtc == DateTime.MinValue || AsUtc(utcNow) - AsUtc(LastAppAttemptUtc) >= TimeSpan.FromHours(6);
        }

        public void RecordAutoAppAttempt(string version, DateTime utcNow)
        {
            if (String.IsNullOrWhiteSpace(version)) throw new ArgumentException("An application update version is required.", "version");
            LastAppAttemptVersion = version.Trim();
            LastAppAttemptUtc = AsUtc(utcNow);
        }

        public static string NormalizeDownloadFolder(string value)
        {
            if (String.IsNullOrWhiteSpace(value)) return null;
            string path = value.Trim().Replace('/', '\\');
            bool drivePath = Regex.IsMatch(path, @"^[A-Za-z]:\\");
            bool networkPath = Regex.IsMatch(path, @"^\\\\[^\\]+\\[^\\]+(?:\\|$)");
            if ((!drivePath && !networkPath) || path.StartsWith(@"\\.\", StringComparison.Ordinal)
                || path.Any(c => Char.IsControl(c) || "<>\"|?*".IndexOf(c) >= 0)
                || path.Where((c, index) => c == ':' && (!drivePath || index != 1)).Any())
                throw new ArgumentException("Choose a complete local or network folder path.", "DownloadFolder");
            string normalized = Path.GetFullPath(path);
            string root = Path.GetPathRoot(normalized);
            return normalized.Length > root.Length ? normalized.TrimEnd('\\') : normalized;
        }

        public static bool IsValidSlotName(string value)
        {
            return !String.IsNullOrWhiteSpace(value) && value.Trim().Length <= 40 && !value.Any(Char.IsControl);
        }

        public static string[] DefaultSlotNames()
        {
            return new string[] { "Slot 1", "Slot 2", "Slot 3", "Slot 4", "Slot 5" };
        }

        public void RecordAutoAttempt(string version, DateTime utcNow)
        {
            if (String.IsNullOrWhiteSpace(version)) throw new ArgumentException("An update version is required.", "version");
            LastAutoAttemptVersion = version.Trim();
            LastAutoAttemptUtc = AsUtc(utcNow);
        }

        private static DateTime AsUtc(DateTime value)
        {
            return value.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(value, DateTimeKind.Utc) : value.ToUniversalTime();
        }
    }
}
