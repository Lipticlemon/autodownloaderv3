using System;
using System.IO;
using ClipDownloader;

internal static class SettingsChecks
{
    private static int Main()
    {
        string run = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "settings-runs", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(run);
        string file = Path.Combine(run, "settings.json");
        try
        {
            AppSettings settings = AppSettings.Load(file);
            Assert(settings.QualityIndex == 0, "New installations should default to best quality.");
            settings.QualityIndex = 2;
            settings.Save(file);
            Assert(AppSettings.Load(file).QualityIndex == 2, "Quality selection must survive a restart.");
            System.Reflection.FieldInfo appUpdatePreference = typeof(AppSettings).GetField("AutoUpdateApp");
            Assert(appUpdatePreference != null, "A separate automatic application-update preference is missing.");
            Assert(settings.AutoUpdateApp, "Missing application preference must keep application updates enabled.");
            Assert(settings.AutoUpdate && settings.LoadWarning == null, "A missing file should default to automatic updates without a warning.");
            File.WriteAllText(file, "{\"version\":1,\"autoUpdate\":false,\"downloadFolder\":\"E:\\\\Existing Clips\"}");
            AppSettings legacy = AppSettings.Load(file);
            Assert(!legacy.AutoUpdate && legacy.AutoUpdateApp && legacy.DownloadFolder == @"E:\Existing Clips", "Adding application updates did not preserve legacy preferences.");
            System.Reflection.FieldInfo slotsField = typeof(AppSettings).GetField("FolderSlots");
            System.Reflection.FieldInfo selectedField = typeof(AppSettings).GetField("SelectedFolderSlot");
            Assert(slotsField != null && selectedField != null, "Five saved folder slots and an active slot are required.");
            string[] slots = (string[])slotsField.GetValue(legacy);
            Assert(slots.Length == 5 && slots[0] == legacy.DownloadFolder && (int)selectedField.GetValue(legacy) == 0, "Existing folder did not migrate to slot 1.");
            Assert(legacy.FolderSlotNames[0] == "Slot 1" && legacy.FolderSlotNames[4] == "Slot 5", "Missing names should default to slot labels.");
            slots[1] = @"E:\Second"; slots[4] = @"E:\Fifth";
            selectedField.SetValue(legacy, 1); legacy.DownloadFolder = slots[1]; legacy.Save(file);
            AppSettings slotRestore = AppSettings.Load(file);
            string[] restoredSlots = (string[])slotsField.GetValue(slotRestore);
            Assert((int)selectedField.GetValue(slotRestore) == 1 && slotRestore.DownloadFolder == @"E:\Second" && restoredSlots[0] == @"E:\Existing Clips" && restoredSlots[4] == @"E:\Fifth", "Independent slots or selected slot did not persist.");
            slotRestore.SelectedFolderSlot = 4; slotRestore.FolderSlots[4] = null; slotRestore.DownloadFolder = null; slotRestore.FolderSlotNames[4] = "Clips \u2728"; slotRestore.Save(file);
            AppSettings named = AppSettings.Load(file);
            Assert(named.SelectedFolderSlot == 4 && named.DownloadFolder == null && named.FolderSlots[0] == @"E:\Existing Clips" && named.FolderSlotNames[4] == "Clips \u2728", "Renaming lost the selected default folder or other slots.");
            File.WriteAllText(file, "{\"version\":1,\"autoUpdate\":false,\"folderSlots\":[\"E:\\\\Existing Clips\",null,null,null,null],\"selectedFolderSlot\":4,\"folderSlotNames\":[null,42,\"  \" ,\"ok\",\"bad\\nname\"]}");
            AppSettings malformedNames = AppSettings.Load(file);
            Assert(malformedNames.LoadWarning == null && !malformedNames.AutoUpdate && malformedNames.SelectedFolderSlot == 4 && malformedNames.FolderSlots[0] == @"E:\Existing Clips" && malformedNames.DownloadFolder == null && malformedNames.FolderSlotNames[0] == "Slot 1" && malformedNames.FolderSlotNames[3] == "ok" && malformedNames.FolderSlotNames[4] == "Slot 5", "Bad labels must not reset unrelated settings.");
            selectedField.SetValue(legacy, 0); legacy.DownloadFolder = slots[0];
            legacy.Save(file);
            AppSettings migrated = AppSettings.Load(file);
            Assert(!migrated.AutoUpdate && migrated.AutoUpdateApp && migrated.DownloadFolder == legacy.DownloadFolder, "Legacy preferences changed when application update defaults were saved.");
            DateTime now = new DateTime(2026, 11, 15, 0, 0, 0, DateTimeKind.Utc);
            Assert(settings.CanAutoAttempt("2026.11.15", now), "First update attempt was blocked.");
            settings.RecordAutoAttempt("2026.11.15", now);
            Assert(!settings.CanAutoAttempt("2026.11.15", now.AddHours(6).AddTicks(-1)), "Cooldown ended too early.");
            Assert(settings.CanAutoAttempt("2026.11.15", now.AddHours(6)), "Cooldown did not end at six hours.");
            Assert(!settings.CanAutoAttempt("2026.11.15", now.AddHours(-1)), "A backwards clock triggered an immediate retry.");
            Assert(settings.CanAutoAttempt("2026.11.16", now), "A new release should bypass the previous release cooldown.");
            Assert(!settings.CanAutoAttempt(" ", now), "An empty release version was accepted.");
            settings.AutoUpdate = false;
            Assert(!settings.CanAutoAttempt("2026.11.16", now), "The off switch did not block automatic attempts.");
            settings.LoadWarning = "This transient warning must not be saved.";
            settings.Save(file);
            AppSettings restored = AppSettings.Load(file);
            Assert(!restored.AutoUpdate && restored.LastAutoAttemptVersion == "2026.11.15" && restored.LastAutoAttemptUtc == now && restored.LastAutoAttemptUtc.Kind == DateTimeKind.Utc, "Settings did not round-trip.");
            Assert(restored.LoadWarning == null && !File.ReadAllText(file).Contains("transient"), "A transient warning was persisted.");
            restored.AutoUpdate = true;
            restored.Save(file);
            Assert(AppSettings.Load(file).AutoUpdate, "Replacing an existing settings file failed.");
            restored.AutoUpdateApp = false;
            restored.RecordAutoAppAttempt("1.2.0", now);
            restored.Save(file);
            AppSettings appRestored = AppSettings.Load(file);
            Assert(!appRestored.AutoUpdateApp && appRestored.LastAppAttemptVersion == "1.2.0" && appRestored.LastAppAttemptUtc == now, "Application update settings did not round-trip separately.");
            Assert(appRestored.AutoUpdate, "The application off switch changed the yt-dlp setting.");
            Assert(!appRestored.CanAutoAppAttempt("1.3.0", now), "The application off switch did not block a new release.");
            appRestored.AutoUpdateApp = true;
            Assert(!appRestored.CanAutoAppAttempt("1.2.0", now.AddMinutes(1)) && appRestored.CanAutoAppAttempt("1.2.0", now.AddHours(6)), "Application retry cooldown is invalid.");
            Assert(!appRestored.CanAutoAppAttempt("1.2.0", now.AddHours(6).AddTicks(-1)), "Application cooldown ended before six hours.");
            Assert(!appRestored.CanAutoAppAttempt("1.2.0", now.AddHours(-1)), "A backwards clock caused an immediate application retry.");
            Assert(!appRestored.CanAutoAppAttempt(" ", now), "An empty application release version was accepted.");
            Assert(appRestored.CanAutoAppAttempt("1.2.1", now), "A newer application release was blocked by an older cooldown.");
            Console.WriteLine("PASS separate application update preference, migration defaults, and persisted retry cooldown.");
            Assert(Directory.GetFiles(run, "*.tmp").Length == 0, "Save left a temporary file behind.");
            Console.WriteLine("PASS defaults, on/off persistence, UTC metadata, six-hour cooldown boundaries, new releases and backwards clock.");

            File.WriteAllText(file, "{\"autoUpdate\":false,");
            AppSettings damaged = AppSettings.Load(file);
            Assert(damaged.AutoUpdate && !String.IsNullOrWhiteSpace(damaged.LoadWarning), "A truncated settings file did not safely reset with a warning.");
            File.WriteAllText(file, "{\"autoUpdate\":\"false\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "An invalid setting type was accepted.");
            File.WriteAllText(file, "{\"lastAutoAttemptVersion\":\"2026.11.15\",\"lastAutoAttemptUtc\":\"not-a-date\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "An invalid timestamp was accepted.");
            File.WriteAllText(file, "{\"autoUpdateApp\":\"false\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "An invalid application-update preference was accepted.");
            File.WriteAllText(file, "{\"lastAppAttemptVersion\":\"1.2.0\",\"lastAppAttemptUtc\":\"not-a-date\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "An invalid application-update timestamp was accepted.");
            File.WriteAllText(file, "{\"lastAppAttemptVersion\":\"1.2.0\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "Missing application retry time was accepted.");
            Console.WriteLine("PASS malformed/truncated settings recovery and invalid type/date detection.");

            settings.Save(file);
            string original = File.ReadAllText(file);
            bool failed = false;
            File.SetAttributes(file, FileAttributes.ReadOnly);
            try { restored.Save(file); }
            catch (UnauthorizedAccessException) { failed = true; }
            catch (IOException) { failed = true; }
            finally { File.SetAttributes(file, FileAttributes.Normal); }
            Assert(failed, "A read-only destination did not report a save error.");
            Assert(File.ReadAllText(file) == original, "A failed save changed the existing settings.");
            Assert(Directory.GetFiles(run, "*.tmp").Length == 0, "A failed save left temporary data behind.");
            Console.WriteLine("PASS read-only save failure preserves existing settings and removes temporary data.");

            settings.DownloadFolder = @"E:\My Clips\Trips\";
            settings.Save(file);
            Assert(AppSettings.Load(file).DownloadFolder == @"E:\My Clips\Trips", "The selected local download folder did not round-trip.");
            settings.DownloadFolder = @"\\server\share\Clips";
            settings.Save(file);
            Assert(AppSettings.Load(file).DownloadFolder == @"\\server\share\Clips", "A network download folder did not round-trip.");
            settings.DownloadFolder = " ";
            settings.Save(file);
            Assert(AppSettings.Load(file).DownloadFolder == null, "A blank download folder should preserve automatic default selection.");
            foreach (string invalid in new string[] { "Clips", @"C:Clips", @"\Clips", @"C:\Clips\bad?name", @"\\?\C:\Clips", @"\\.\pipe\Clips", @"\\server", @"C:\Clips:stream" })
            {
                bool rejected = false;
                try { AppSettings.NormalizeDownloadFolder(invalid); }
                catch (ArgumentException) { rejected = true; }
                Assert(rejected, "Invalid download folder accepted: " + invalid);
            }
            File.WriteAllText(file, "{\"downloadFolder\":\"relative-folder\"}");
            Assert(AppSettings.Load(file).LoadWarning != null, "An invalid saved folder did not produce a settings warning.");
            Console.WriteLine("PASS local/network folder persistence, blank default, and invalid relative/device/path rejection.");
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("FAIL " + ex);
            return 1;
        }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }
}
