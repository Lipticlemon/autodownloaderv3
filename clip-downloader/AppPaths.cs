using System;
using System.IO;
using System.Runtime.InteropServices;

namespace ClipDownloader
{
    public static class AppPaths
    {
        private const string LegacyInstall = @"E:\Apps\Clip Downloader";
        private const string LegacyDownloads = @"E:\Download D-DRIVE\Clips";

        public static string SettingsPath
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "settings.json"); }
        }

        public static string DefaultDownloadFolder
        {
            get
            {
                string downloads = KnownDownloadsFolder();
                if (String.IsNullOrWhiteSpace(downloads))
                    downloads = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                return Path.Combine(downloads, "Clip Downloader");
            }
        }

        public static AppSettings LoadSettings()
        {
            string appDirectory = AppDomain.CurrentDomain.BaseDirectory;
            return LoadSettings(SettingsPath, appDirectory, Path.Combine(appDirectory, "settings.json"), Directory.Exists);
        }

        internal static AppSettings LoadSettings(string settingsPath, string baseDirectory, string portableSettingsPath, Func<string, bool> directoryExists)
        {
            if (File.Exists(settingsPath)) return AppSettings.Load(settingsPath);
            AppSettings settings = File.Exists(portableSettingsPath) ? AppSettings.Load(portableSettingsPath) : new AppSettings();
            string normalizedBase = Path.GetFullPath(baseDirectory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (String.IsNullOrWhiteSpace(settings.DownloadFolder)
                && String.Equals(normalizedBase, LegacyInstall, StringComparison.OrdinalIgnoreCase)
                && directoryExists(LegacyDownloads))
                settings.DownloadFolder = LegacyDownloads;
            return settings;
        }

        private static string KnownDownloadsFolder()
        {
            IntPtr pointer = IntPtr.Zero;
            try
            {
                Guid downloadsId = new Guid("374DE290-123F-4565-9164-39C4925E467B");
                int result = SHGetKnownFolderPath(ref downloadsId, 0, IntPtr.Zero, out pointer);
                return result == 0 && pointer != IntPtr.Zero ? Marshal.PtrToStringUni(pointer) : null;
            }
            catch (DllNotFoundException) { return null; }
            catch (EntryPointNotFoundException) { return null; }
            finally { if (pointer != IntPtr.Zero) Marshal.FreeCoTaskMem(pointer); }
        }

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SHGetKnownFolderPath(ref Guid folderId, uint flags, IntPtr token, out IntPtr path);
    }
}
