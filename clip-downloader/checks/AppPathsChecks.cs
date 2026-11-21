using System;
using System.IO;
using ClipDownloader;

internal static class AppPathsChecks
{
    private static int Main()
    {
        string run = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "paths-runs", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(run);
        string userSettings = Path.Combine(run, "profile", "settings.json");
        string portableSettings = Path.Combine(run, "portable.json");
        try
        {
            Assert(AppPaths.SettingsPath == Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "settings.json"), "Settings are not per-user.");
            Assert(Path.IsPathRooted(AppPaths.DefaultDownloadFolder) && Path.GetFileName(AppPaths.DefaultDownloadFolder) == "Clip Downloader", "Default Downloads location is not absolute or app-specific.");
            Assert(AppPaths.DefaultDownloadFolder != @"E:\Download D-DRIVE\Clips", "A personal download path leaked into the general default.");
            AppSettings fresh = AppPaths.LoadSettings(userSettings, Path.Combine(run, "new-install"), portableSettings, delegate { return true; });
            Assert(fresh.DownloadFolder == null && fresh.AutoUpdate, "A fresh install inherited a legacy preference.");
            AppSettings legacy = AppPaths.LoadSettings(userSettings, @"E:\Apps\Clip Downloader\", portableSettings, delegate { return true; });
            Assert(legacy.DownloadFolder == @"E:\Download D-DRIVE\Clips", "The exact legacy installation did not preserve its existing folder.");
            AppSettings unrelated = AppPaths.LoadSettings(userSettings, @"E:\Apps\Clip Downloader Other", portableSettings, delegate { return true; });
            Assert(unrelated.DownloadFolder == null, "A similarly named installation inherited a personal folder.");
            AppSettings unavailable = AppPaths.LoadSettings(userSettings, @"E:\Apps\Clip Downloader", portableSettings, delegate { return false; });
            Assert(unavailable.DownloadFolder == null, "Migration selected a folder that does not exist.");
            Assert(!File.Exists(userSettings), "Reading/migrating preferences wrote profile settings.");
            Console.WriteLine("PASS per-user settings, Windows Downloads default, exact legacy-path migration, and missing-folder fallback.");

            new AppSettings { AutoUpdate = false, DownloadFolder = @"D:\Portable Clips" }.Save(portableSettings);
            AppSettings migrated = AppPaths.LoadSettings(userSettings, @"E:\Apps\Clip Downloader", portableSettings, delegate { return true; });
            Assert(!migrated.AutoUpdate && migrated.DownloadFolder == @"D:\Portable Clips", "A saved portable preference was replaced during migration.");
            new AppSettings { AutoUpdate = true, DownloadFolder = @"C:\Current Clips" }.Save(userSettings);
            AppSettings current = AppPaths.LoadSettings(userSettings, @"E:\Apps\Clip Downloader", portableSettings, delegate { return true; });
            Assert(current.AutoUpdate && current.DownloadFolder == @"C:\Current Clips", "Current profile settings did not take precedence over portable settings.");
            Console.WriteLine("PASS portable preference migration and existing profile preference precedence; all test writes isolated.");
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine("FAIL " + ex); return 1; }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }
}
