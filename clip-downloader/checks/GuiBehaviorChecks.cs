using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using ClipDownloader;

internal static class GuiBehaviorChecks
{
    private static readonly BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    private static int failures;
    private static string selected;

    [STAThread]
    private static int Main(string[] args)
    {
        selected = args.Length > 0 ? args[0] : null;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Run("application updates have separate visible controls", AppUpdateControls);
        Run("automatic app update waits for verified staging before restart", AutomaticAppUpdate);
        Run("application automatic-update off switch preserves manual installation", DisabledAppUpdate);
        Run("application update waits for active download and keeps its preferences", PendingAppUpdate);
        Run("turning off automatic app updates discards deferred installation", PendingAppUpdateTurnedOff);
        Run("enabling app updates during download queues a fresh check", AppEnabledDuringDownload);
        Run("enabling app updates joins an in-flight manual check", AppEnabledDuringManualCheck);
        Run("app update failure keeps GUI usable and respects retry cooldown", FailedAppUpdate);
        Run("app update launcher failure keeps the current application open", FailedAppLaunch);
        Run("app and downloader installations do not overlap", SerializedInstallations);
        Run("closing during app update checks ignores late success or failure", CloseDuringAppCheck);
        Run("closing during app staging never launches a late update", CloseDuringAppStage);
        Run("closed downloads ignore late completion or failure", CloseDuringDownload);
        Run("short windows keep footer controls reachable by scrolling", ShortWindowLayout);
        Run("platform tabs keep separate inputs and validate matching links", PlatformTabs);
        Run("download folder follows per-computer preferences and can be changed", DownloadFolderPreferences);
        Run("folder slot selection persists and rolls back if settings cannot be saved", FolderSlotPersistence);
        Run("folder slot names persist independently and roll back on save failure", FolderSlotRename);
        Run("downloader update feedback omits version and preserves download status", DownloaderUpdateFeedback);
        Run("custom filename input forwards names and preserves blank default", CustomFileName);
        Run("custom filename removes only one final video extension", FileNameSingleNormalization);
        Run("invalid custom filenames block download without locking controls", InvalidFileName);
        Run("custom filename input locks during download and unlocks after success", FileNameBusySuccess);
        Run("custom filename input unlocks after cancellation and failure", FileNameCancelAndFailure);
        Run("automatic update installs an available release", AutomaticUpdate);
        Run("installer source lag does not recursively retry", SourceLag);
        Run("automatic-update off switch blocks installs", DisabledUpdate);
        Run("available update waits for active download then runs", PendingUpdate);
        Run("turning off automatic updates discards pending install", PendingUpdateTurnedOff);
        Run("enabling automatic updates while downloading queues a fresh check", EnabledDuringDownload);
        Run("enabling automatic updates joins an in-flight manual check", EnabledDuringManualCheck);
        Run("update failures leave downloading available", FailedUpdate);
        Run("late download progress does not overwrite completion", LateProgress);
        Run("closing suppresses pending automatic install", PendingUpdateClosing);
        Run("closing during update check ignores late success", CloseDuringSuccessfulCheck);
        Run("closing during update check ignores late failure", CloseDuringFailedCheck);
        Run("supported sites loads all entries and filters case-insensitively", SitesSearch);
        Run("supported sites can retry a failed load", SitesRetry);
        Run("supported sites ignores completion after close", SitesCloseDuringLoad);
        Console.WriteLine(failures == 0 ? "All GUI behavior checks passed; no real download or update installer was run." : failures + " GUI behavior check(s) failed.");
        return failures == 0 ? 0 : 1;
    }

    private static void AppUpdateControls()
    {
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings()))
        {
            FieldInfo field = typeof(MainForm).GetField("appUpdates", Private);
            Assert(field != null, "The application update button is missing.");
            Assert(Field<CheckBox>(form, "autoUpdateApp").Text == "Auto-update app", "Application and downloader update preferences are not distinguished.");
            Assert(Field<Label>(form, "appVersion").Text.StartsWith("App " + typeof(MainForm).Assembly.GetName().Version.ToString(3)), "The application version is missing.");
        }
    }

    private static void AutomaticAppUpdate()
    {
        FakeEngine engine = new FakeEngine();
        FakeAppUpdater updater = new FakeAppUpdater { StageGate = new TaskCompletionSource<string>() };
        using (MainForm form = OpenMain(engine, new AppSettings(), updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Assert(updater.StageCalls == 1 && updater.LaunchCalls == 0, "The app restarted before staging completed.");
            Assert(Field<bool>(form, "busy") && !Field<Button>(form, "download").Enabled, "Downloads were allowed while the app was being staged.");
            Assert(!Field<Button>(form, "updates").Enabled, "A downloader installation was allowed while the app was being staged.");
            updater.StageGate.SetResult("verified-test-stage");
            Await(checking);
            Assert(updater.LaunchCalls == 1 && updater.LaunchedStage == "verified-test-stage", "The verified stage was not passed to the updater helper.");
            Assert(form.IsDisposed && Field<bool>(form, "allowClose"), "The app did not close after launching its updater helper.");
            Assert(engine.UpdateCalls == 0, "A downloader update started during application restart.");
        }
    }

    private static void DisabledAppUpdate()
    {
        FakeAppUpdater updater = new FakeAppUpdater();
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings { AutoUpdateApp = false }, updater))
        {
            Await(InvokeTask(form, "CheckAppUpdates", true));
            Assert(updater.CheckCalls == 1 && updater.StageCalls == 0, "The application off switch did not block automatic installation.");
            Assert(Field<Button>(form, "appUpdates").Text == "Install app update", "Manual app installation disappeared while automatic updates were off.");
            Field<Button>(form, "appUpdates").PerformClick();
            PumpUntil(delegate { return form.IsDisposed; });
            Assert(updater.StageCalls == 1 && updater.LaunchCalls == 1, "Manual app installation did not work with automatic updates off.");
        }
    }

    private static void PendingAppUpdate()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        FakeAppUpdater updater = new FakeAppUpdater { CheckGate = new TaskCompletionSource<AppRelease>() };
        AppSettings preferences = new AppSettings { AutoUpdate = false, DownloadFolder = @"E:\Saved Clips" };
        using (MainForm form = OpenMain(engine, preferences, updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            updater.CheckGate.SetResult(updater.Release());
            Await(checking);
            Assert(updater.StageCalls == 0 && engine.DownloadCalls == 1, "An app update interrupted an active download.");
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(updater.StageCalls == 1 && updater.LaunchCalls == 1, "The app update did not start after the download completed.");
            Assert(preferences.DownloadFolder == @"E:\Saved Clips" && !preferences.AutoUpdate, "App updating changed the user's download folder or downloader preference.");
            Assert(preferences.LastAppAttemptVersion == updater.Version, "The app attempt was not recorded before restart.");
        }
    }

    private static void PendingAppUpdateTurnedOff()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        FakeAppUpdater updater = new FakeAppUpdater { CheckGate = new TaskCompletionSource<AppRelease>() };
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }, updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            updater.CheckGate.SetResult(updater.Release());
            Await(checking);
            Field<CheckBox>(form, "autoUpdateApp").Checked = false;
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(updater.StageCalls == 0 && !form.IsDisposed, "Turning app updates off did not discard a deferred installation.");
        }
    }

    private static void AppEnabledDuringDownload()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        FakeAppUpdater updater = new FakeAppUpdater();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false, AutoUpdateApp = false }, updater))
        {
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            Field<CheckBox>(form, "autoUpdateApp").Checked = true;
            Application.DoEvents();
            Assert(updater.CheckCalls == 0, "Enabling app updates interrupted an active download.");
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(updater.CheckCalls == 1 && updater.LaunchCalls == 1, "Enabling app updates while busy did not queue a fresh check.");
        }
    }

    private static void AppEnabledDuringManualCheck()
    {
        FakeAppUpdater updater = new FakeAppUpdater { CheckGate = new TaskCompletionSource<AppRelease>() };
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings { AutoUpdateApp = false }, updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", false);
            Field<CheckBox>(form, "autoUpdateApp").Checked = true;
            Application.DoEvents();
            Assert(updater.CheckCalls == 1 && updater.StageCalls == 0, "Enabling app updates started a duplicate check.");
            updater.CheckGate.SetResult(updater.Release());
            Await(checking);
            Assert(updater.LaunchCalls == 1, "Automatic app-update intent was lost during a manual check.");
        }
    }

    private static void FailedAppUpdate()
    {
        FakeAppUpdater updater = new FakeAppUpdater { StageError = new InvalidOperationException("Simulated verification failure") };
        AppSettings preferences = new AppSettings { AutoUpdate = false };
        using (MainForm form = OpenMain(new FakeEngine(), preferences, updater))
        {
            Await(InvokeTask(form, "CheckAppUpdates", true));
            Assert(updater.StageCalls == 1 && updater.LaunchCalls == 0 && !form.IsDisposed, "A failed stage restarted the app.");
            Assert(!Field<bool>(form, "busy") && Field<Button>(form, "download").Enabled && !Field<Button>(form, "cancel").Enabled, "A failed app update locked download controls.");
            Assert(Field<Label>(form, "status").Text == "Couldn't update the application", "The failed app update was reported as successful.");
            Await(InvokeTask(form, "CheckAppUpdates", true));
            Assert(updater.StageCalls == 1, "The same failed application release retried immediately.");
            preferences.LastAppAttemptUtc = DateTime.UtcNow.AddHours(-6).AddSeconds(-1);
            Await(InvokeTask(form, "CheckAppUpdates", true));
            Assert(updater.StageCalls == 2, "The application release was not retried after its six-hour cooldown.");
            Field<Button>(form, "appUpdates").PerformClick();
            PumpUntil(delegate { return updater.StageCalls == 3 && !Field<bool>(form, "busy"); });
            Assert(updater.LaunchCalls == 0, "An unverified application release reached the launcher.");
        }
    }

    private static void FailedAppLaunch()
    {
        FakeAppUpdater updater = new FakeAppUpdater { LaunchError = new InvalidOperationException("Simulated launch failure") };
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings(), updater))
        {
            Await(InvokeTask(form, "CheckAppUpdates", true));
            Assert(updater.StageCalls == 1 && updater.LaunchCalls == 1 && !form.IsDisposed, "A failed helper launch closed the current application.");
            Assert(Field<Button>(form, "download").Enabled && !Field<bool>(form, "closing"), "A failed helper launch left the application unusable.");
        }
    }

    private static void SerializedInstallations()
    {
        FakeEngine engine = new FakeEngine { UpdateGate = new TaskCompletionSource<bool>() };
        FakeAppUpdater updater = new FakeAppUpdater();
        using (MainForm form = OpenMain(engine, new AppSettings(), updater))
        {
            Task updating = InvokeTask(form, "UpdateDownloader");
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Await(checking);
            Assert(engine.UpdateCalls == 1 && updater.CheckCalls == 0 && updater.StageCalls == 0, "The app updater overlapped the downloader installer.");
            engine.UpdateGate.SetResult(true);
            Await(updating);
            Assert(updater.LaunchCalls == 1, "The queued app update was lost after downloader installation.");
        }
        engine = new FakeEngine();
        updater = new FakeAppUpdater { StageGate = new TaskCompletionSource<string>() };
        using (MainForm form = OpenMain(engine, new AppSettings(), updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Await(InvokeTask(form, "CheckUpdates", true));
            Await(InvokeTask(form, "UpdateDownloader"));
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Await(InvokeTask(form, "Download"));
            Assert(engine.CheckCalls == 0 && engine.UpdateCalls == 0 && engine.DownloadCalls == 0, "A downloader operation overlapped application staging.");
            updater.StageGate.SetResult("verified-test-stage");
            Await(checking);
        }
    }

    private static void CloseDuringAppCheck()
    {
        foreach (bool fail in new bool[] { false, true })
        {
            FakeAppUpdater updater = new FakeAppUpdater { CheckGate = new TaskCompletionSource<AppRelease>() };
            using (MainForm form = OpenMain(new FakeEngine(), new AppSettings(), updater))
            {
                Task checking = InvokeTask(form, "CheckAppUpdates", true);
                Label label = Field<Label>(form, "appVersion");
                form.Close();
                string disposedText = label.Text;
                if (fail) updater.CheckGate.SetException(new InvalidOperationException("Late app check failure"));
                else updater.CheckGate.SetResult(updater.Release());
                Await(checking);
                Assert(form.IsDisposed && label.Text == disposedText && updater.StageCalls == 0, "A late app check mutated the closed application or started staging.");
            }
        }
    }

    private static void CloseDuringAppStage()
    {
        FakeAppUpdater updater = new FakeAppUpdater { StageGate = new TaskCompletionSource<string>() };
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings(), updater))
        {
            Task checking = InvokeTask(form, "CheckAppUpdates", true);
            Label label = Field<Label>(form, "status");
            form.Dispose();
            string disposedText = label.Text;
            Assert(updater.StageToken.IsCancellationRequested, "Closing did not cancel application staging.");
            updater.StageGate.SetResult("late-stage-that-must-not-launch");
            Await(checking);
            Assert(updater.LaunchCalls == 0 && label.Text == disposedText, "Late staging launched an update or changed a disposed control.");
        }
    }

    private static void CloseDuringDownload()
    {
        foreach (bool fail in new bool[] { false, true })
        {
            FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
            FakeAppUpdater updater = new FakeAppUpdater();
            using (MainForm form = OpenMain(engine, new AppSettings(), updater))
            {
                Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
                Task downloading = InvokeTask(form, "Download");
                Label label = Field<Label>(form, "status");
                form.Dispose();
                string disposedText = label.Text;
                Assert(engine.DownloadToken.IsCancellationRequested, "Closing did not cancel the active download.");
                if (fail) engine.DownloadGate.SetException(new InvalidOperationException("Late download failure"));
                else engine.DownloadGate.SetResult(true);
                Await(downloading);
                Assert(label.Text == disposedText && updater.StageCalls == 0, "Late download completion changed disposed controls or started an app update.");
            }
        }
    }

    private static void ShortWindowLayout()
    {
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings()))
        {
            form.Size = form.MinimumSize;
            Application.DoEvents();
            Assert(form.Height <= 700, "The minimum window height still exceeds a short laptop display: " + form.Height);
            Panel viewport = Field<Panel>(form, "viewport");
            Assert(viewport.AutoScroll, "The content cannot scroll on shorter displays.");
            viewport.ScrollControlIntoView(Field<Button>(form, "appUpdates"));
            Application.DoEvents();
            Point bottom = viewport.PointToClient(Field<Button>(form, "appUpdates").PointToScreen(new Point(0, Field<Button>(form, "appUpdates").Height)));
            Assert(bottom.Y <= viewport.ClientSize.Height, "The application update button cannot be reached by scrolling.");
            viewport.ScrollControlIntoView(Field<CheckBox>(form, "autoUpdateApp"));
            Application.DoEvents();
            bottom = viewport.PointToClient(Field<CheckBox>(form, "autoUpdateApp").PointToScreen(new Point(0, Field<CheckBox>(form, "autoUpdateApp").Height)));
            Assert(bottom.Y <= viewport.ClientSize.Height, "The app automatic-update preference cannot be reached by scrolling.");
        }
    }

    private static void DownloadFolderPreferences()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        string first = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "Clips first");
        string second = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "Clips second");
        AppSettings preferences = new AppSettings { AutoUpdate = false, DownloadFolder = first };
        using (MainForm form = OpenMain(engine, preferences))
        {
            Assert(Field<string>(form, "folder") == first, "The saved download folder was ignored.");
            bool changed = (bool)form.GetType().GetMethod("SetDownloadFolder", Private).Invoke(form, new object[] { second });
            Assert(changed && preferences.DownloadFolder == second, "Changing the folder did not update preferences.");
            ComboBox slots = Field<ComboBox>(form, "folderSlot");
            Assert(slots.Items.Count == 5 && slots.SelectedIndex == 0, "Five folder slots should be visible with slot 1 selected.");
            slots.SelectedIndex = 1;
            Assert(preferences.SelectedFolderSlot == 1 && Field<string>(form, "folder") == AppPaths.DefaultDownloadFolder, "Selecting an empty slot should use the computer's default folder.");
            Assert((bool)form.GetType().GetMethod("SetDownloadFolder", Private).Invoke(form, new object[] { first }), "Could not choose the second slot folder.");
            slots.SelectedIndex = 0;
            Assert(preferences.DownloadFolder == second && Field<string>(form, "folder") == second && preferences.FolderSlots[1] == first, "Switching slots did not restore the original independent folder.");
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task download = InvokeTask(form, "Download");
            Assert(engine.LastRequest.Folder == second, "Download went to the old folder.");
            Assert(!Field<Button>(form, "changeFolder").Enabled, "The destination can change during a download.");
            Assert(!slots.Enabled, "Folder slot can change during a download.");
            engine.DownloadGate.SetResult(true);
            Await(download);
            Assert(Field<Button>(form, "changeFolder").Enabled, "Folder selection stayed disabled after download.");
        }
        using (MainForm form = OpenMain(new FakeEngine(), new AppSettings { AutoUpdate = false }))
            Assert(Field<string>(form, "folder") == AppPaths.DefaultDownloadFolder, "A fresh computer did not use its own Downloads folder.");
    }

    private static void FolderSlotPersistence()
    {
        string dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "clip-slot-test-" + Guid.NewGuid().ToString("N"));
        System.IO.Directory.CreateDirectory(dir);
        string file = System.IO.Path.Combine(dir, "settings.json");
        string first = System.IO.Path.Combine(dir, "first"), fifth = System.IO.Path.Combine(dir, "fifth");
        AppSettings preferences = new AppSettings { AutoUpdate = false, DownloadFolder = first };
        try
        {
            using (MainForm form = new MainForm(new FakeEngine(), preferences, file))
            {
                form.PreviewMode = true; ShowHidden(form);
                ComboBox slots = Field<ComboBox>(form, "folderSlot");
                slots.SelectedIndex = 4;
                Assert((bool)form.GetType().GetMethod("SetDownloadFolder", Private).Invoke(form, new object[] { fifth }), "Setting the fifth folder failed.");
                AppSettings saved = AppSettings.Load(file);
                Assert(saved.SelectedFolderSlot == 4 && saved.DownloadFolder == fifth && saved.FolderSlots[0] == first, "Selected slot and independent paths were not saved.");
                System.IO.File.SetAttributes(file, System.IO.FileAttributes.ReadOnly);
                try
                {
                    slots.SelectedIndex = 0;
                    Assert(slots.SelectedIndex == 4 && preferences.SelectedFolderSlot == 4 && preferences.DownloadFolder == fifth && Field<string>(form, "folder") == fifth, "A failed save did not restore the previous selected slot.");
                }
                finally { System.IO.File.SetAttributes(file, System.IO.FileAttributes.Normal); }
                saved = AppSettings.Load(file);
                Assert(saved.SelectedFolderSlot == 4 && saved.DownloadFolder == fifth, "A failed slot save changed persisted settings.");
            }
        }
        finally { if (System.IO.File.Exists(file)) System.IO.File.Delete(file); System.IO.Directory.Delete(dir); }
    }

    private static void DownloaderUpdateFeedback()
    {
        FakeEngine engine = new FakeEngine(); engine.Latest = engine.Current;
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            Assert(form.GetType().GetField("version", Private) == null, "The old version label remains visible.");
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(Field<Label>(form, "status").Text != "yt-dlp is up to date", "The unwanted update message is visible.");
            Assert(!Field<Label>(form, "status").Text.Contains(engine.Current), "Version number is still displayed.");
            TaskCompletionSource<UpdateInfo> gate = new TaskCompletionSource<UpdateInfo>(); engine.Checks.Enqueue(gate.Task);
            Task check = InvokeTask(form, "CheckUpdates", true);
            engine.DownloadGate = new TaskCompletionSource<bool>();
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task download = InvokeTask(form, "Download");
            string downloading = Field<Label>(form, "status").Text;
            gate.SetException(new InvalidOperationException("network fixture")); Await(check);
            Assert(Field<Label>(form, "status").Text == downloading, "Background update error obscured download progress.");
            engine.DownloadGate.SetResult(true); Await(download);
        }
    }

    private static void PlatformTabs()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            TabControl tabs = Field<TabControl>(form, "platformTabs");
            Assert(tabs.TabPages.Count == 4 && tabs.TabPages[0].Text == "All" && tabs.TabPages[1].Text == "Instagram" && tabs.TabPages[2].Text == "YouTube" && tabs.TabPages[3].Text == "TikTok", "Missing platform tabs.");
            TextBox link = Field<TextBox>(form, "link"), name = Field<TextBox>(form, "fileName");
            link.Text = "https://example.invalid/video"; name.Text = "All clip";
            tabs.SelectedIndex = 1; link.Text = "https://www.instagram.com/reel/example"; name.Text = "IG clip";
            tabs.SelectedIndex = 0; Assert(link.Text.Contains("example.invalid") && name.Text == "All clip", "All tab lost its draft.");
            tabs.SelectedIndex = 1; Assert(link.Text.Contains("instagram.com") && name.Text == "IG clip", "Instagram tab lost its draft.");
            tabs.SelectedIndex = 2; link.Text = "https://example.invalid/video"; Await(InvokeTask(form, "Download"));
            Assert(engine.DownloadCalls == 0, "A mismatched link reached a platform-specific download.");
            link.Text = "https://youtube.com.example.invalid/video"; Await(InvokeTask(form, "Download"));
            Assert(engine.DownloadCalls == 0, "A misleading domain was accepted.");
            link.Text = "https://youtu.be/example"; engine.DownloadGate = new TaskCompletionSource<bool>();
            Task running = InvokeTask(form, "Download"); Assert(!tabs.Enabled, "Platform switching remained enabled during a download.");
            engine.DownloadGate.SetResult(true); Await(running); Assert(tabs.Enabled, "Platform switching did not recover after download.");
            Assert(engine.DownloadCalls == 1, "YouTube short links were rejected.");
            MethodInfo match = form.GetType().GetMethod("MatchesPlatform", BindingFlags.Static | BindingFlags.NonPublic);
            Assert((bool)match.Invoke(null, new object[] { new Uri("https://www.instagram.com/reel/a"), 1 }), "Instagram link rejected.");
            Assert((bool)match.Invoke(null, new object[] { new Uri("https://vm.tiktok.com/example"), 3 }), "TikTok short link rejected.");
            Assert((bool)match.Invoke(null, new object[] { new Uri("https://example.invalid/video"), 0 }), "All tab rejected another platform.");
        }
    }

    private static void FolderSlotRename()
    {
        string dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "clip-rename-test-" + Guid.NewGuid().ToString("N"));
        System.IO.Directory.CreateDirectory(dir);
        string file = System.IO.Path.Combine(dir, "settings.json");
        string first = System.IO.Path.Combine(dir, "first");
        AppSettings preferences = new AppSettings { AutoUpdate = false, DownloadFolder = null, SelectedFolderSlot = 4 };
        preferences.FolderSlots[0] = first;
        try
        {
            using (MainForm form = new MainForm(new FakeEngine(), preferences, file))
            {
                form.PreviewMode = true; ShowHidden(form);
                ComboBox slots = Field<ComboBox>(form, "folderSlot");
                MethodInfo rename = form.GetType().GetMethod("SetFolderSlotName", Private);
                Assert(slots.SelectedIndex == 4 && preferences.FolderSlots[0] == first, "Existing selected slot and folder were not preserved.");
                Assert(!(bool)rename.Invoke(form, new object[] { "  " }), "Blank name accepted.");
                Assert(!(bool)rename.Invoke(form, new object[] { "bad\nname" }), "Control character accepted.");
                Assert((bool)rename.Invoke(form, new object[] { "  My clips  " }), "Rename failed.");
                Assert(slots.SelectedIndex == 4 && slots.Items[4].ToString() == "My clips", "Combo selection or label changed unexpectedly.");
                slots.SelectedIndex = 0; slots.SelectedIndex = 4;
                Assert(slots.Text == "My clips" && preferences.DownloadFolder == null, "Renamed slot did not keep its default folder.");
                AppSettings saved = AppSettings.Load(file);
                Assert(saved.FolderSlotNames[4] == "My clips" && saved.SelectedFolderSlot == 4 && saved.FolderSlots[0] == first, "Slot name or paths did not persist.");
                System.IO.File.SetAttributes(file, System.IO.FileAttributes.ReadOnly);
                try { Assert(!(bool)rename.Invoke(form, new object[] { "Another" }), "Read-only save unexpectedly succeeded."); }
                finally { System.IO.File.SetAttributes(file, System.IO.FileAttributes.Normal); }
                Assert(slots.Items[4].ToString() == "My clips" && preferences.FolderSlotNames[4] == "My clips", "Failed save did not roll back the slot name.");
                Assert(Field<Label>(form, "status").Text == "Couldn't save settings", "Save failure is not visible.");
            }
        }
        finally { if (System.IO.File.Exists(file)) System.IO.File.Delete(file); System.IO.Directory.Delete(dir); }
    }

    private static TextBox FileNameInput(MainForm form)
    {
        FieldInfo field = form.GetType().GetField("fileName", Private);
        Assert(field != null, "Optional filename input is missing.");
        TextBox input = (TextBox)field.GetValue(form);
        Assert(input != null && input.Visible && input.AccessibleName == "Video file name (optional)", "Optional filename input is not visible or accessible.");
        return input;
    }

    private static string RequestedFileName(FakeEngine engine)
    {
        Assert(engine.LastRequest != null, "Download did not reach the engine.");
        FieldInfo field = engine.LastRequest.GetType().GetField("FileName");
        Assert(field != null, "Download request has no filename value.");
        return (string)field.GetValue(engine.LastRequest);
    }

    private static void CustomFileName()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            TextBox name = FileNameInput(form);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            name.Text = "  Holiday cut  ";
            Field<CheckBox>(form, "playlist").Checked = true;
            Await(InvokeTask(form, "Download"));
            Assert(RequestedFileName(engine) == "Holiday cut", "Custom filename was not trimmed and forwarded.");
            Assert(engine.LastRequest.Playlist, "Naming the download changed the playlist choice.");
            name.Text = " My clip.MP4 ";
            Await(InvokeTask(form, "Download"));
            Assert(RequestedFileName(engine) == "My clip.MP4", "The UI changed the name instead of forwarding the trimmed input for the backend to normalize once.");
            name.Text = "   ";
            Await(InvokeTask(form, "Download"));
            Assert(RequestedFileName(engine) == null, "A blank filename did not preserve automatic video-title naming.");
        }
    }

    private static void FileNameSingleNormalization()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            FileNameInput(form).Text = "  My clip.mp4.mov  ";
            string url = "https://example.invalid/fixture.mp4";
            Field<TextBox>(form, "link").Text = url;
            Await(InvokeTask(form, "Download"));
            string folder = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "filename-gui-" + Guid.NewGuid().ToString("N"));
            List<string> arguments = DownloaderEngine.BuildDownloadArguments(engine.LastRequest, url, folder, null, null);
            string output = arguments[arguments.IndexOf("--output") + 1];
            Assert(output == "My clip.mp4.%(ext)s", "The UI/backend naming path removed more than one trailing extension: " + output);
        }
    }

    private static void InvalidFileName()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            TextBox name = FileNameInput(form);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            foreach (string value in new string[] { @"..\outside", @"C:\clip", "bad/name", "CON", ".mp4", "bad|name" })
            {
                name.Text = value;
                Await(InvokeTask(form, "Download"));
                Assert(engine.DownloadCalls == 0, "An invalid filename reached the downloader: " + value);
                Assert(Field<Label>(form, "status").Text == "Check the file name", "Filename validation did not identify the problem.");
                Assert(name.Enabled && Field<Button>(form, "download").Enabled && !Field<Button>(form, "cancel").Enabled, "Filename validation locked the download controls.");
            }
        }
    }

    private static void FileNameBusySuccess()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            TextBox name = FileNameInput(form);
            name.Text = "Test cut";
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task pending = InvokeTask(form, "Download");
            Assert(engine.DownloadCalls == 1 && !name.Enabled, "Filename remained editable during its active download.");
            engine.DownloadGate.SetResult(true);
            Await(pending);
            Assert(name.Enabled && name.Text == "" && Field<Label>(form, "status").Text == "Download complete", "Filename did not clear after success.");
        }
    }

    private static void FileNameCancelAndFailure()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            TextBox name = FileNameInput(form);
            name.Text = "Test cut";
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task pending = InvokeTask(form, "Download");
            Field<Button>(form, "cancel").PerformClick();
            Assert(engine.DownloadToken.IsCancellationRequested, "Cancel did not reach the active named download.");
            engine.DownloadGate.SetCanceled();
            Await(pending);
            Assert(name.Enabled && name.Text == "Test cut" && Field<Label>(form, "status").Text == "Download cancelled", "Filename did not unlock after cancellation.");
            engine.DownloadGate = null;
            engine.DownloadError = new InvalidOperationException("Simulated named download failure");
            Await(InvokeTask(form, "Download"));
            Assert(name.Enabled && name.Text == "Test cut" && Field<Button>(form, "download").Enabled && Field<Label>(form, "status").Text == "Couldn't download this link", "Filename did not unlock after failure.");
        }
    }

    private static void AutomaticUpdate()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(engine.UpdateCalls == 1 && engine.Current == engine.Latest, "An available release did not install automatically.");
            Assert(Field<Button>(form, "download").Enabled, "Download was not re-enabled after an automatic update.");
            Assert(Field<Label>(form, "status").Text == "Downloader updated", "Successful update status was not shown.");
        }
    }

    private static void SourceLag()
    {
        FakeEngine engine = new FakeEngine { InstallerLags = true };
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(engine.UpdateCalls == 1, "Installer lag caused a recursive update retry.");
            Assert(Field<Label>(form, "status").Text == "No update installed", "An unchanged version was reported as updated.");
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(engine.UpdateCalls == 1, "Same-release cooldown was ignored.");
            Field<Button>(form, "updates").PerformClick();
            PumpUntil(delegate { return !Field<bool>(form, "busy"); });
            Assert(engine.UpdateCalls == 2, "Manual update could not bypass the automatic retry cooldown.");
        }
    }

    private static void DisabledUpdate()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(engine.UpdateCalls == 0, "The disabled automatic updater installed a release.");
            Assert(Field<Button>(form, "updates").Text == "Update downloader", "The manual update option disappeared when automatic updates were disabled.");
        }
    }

    private static void PendingUpdate()
    {
        FakeEngine engine = new FakeEngine();
        TaskCompletionSource<UpdateInfo> check = new TaskCompletionSource<UpdateInfo>();
        engine.Checks.Enqueue(check.Task);
        engine.DownloadGate = new TaskCompletionSource<bool>();
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Task checking = InvokeTask(form, "CheckUpdates", true);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            Assert(engine.DownloadCalls == 1 && Field<bool>(form, "busy"), "Fake download did not start during the read-only update check.");
            check.SetResult(engine.Release());
            Await(checking);
            Assert(engine.UpdateCalls == 0, "An update interrupted an active download.");
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(engine.UpdateCalls == 1 && engine.Current == engine.Latest, "Queued update did not run after download completion.");
        }
    }

    private static void PendingUpdateTurnedOff()
    {
        FakeEngine engine = new FakeEngine();
        TaskCompletionSource<UpdateInfo> check = new TaskCompletionSource<UpdateInfo>();
        engine.Checks.Enqueue(check.Task);
        engine.DownloadGate = new TaskCompletionSource<bool>();
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Task checking = InvokeTask(form, "CheckUpdates", true);
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            check.SetResult(engine.Release());
            Await(checking);
            Field<CheckBox>(form, "autoUpdate").Checked = false;
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(engine.UpdateCalls == 0, "Turning automatic updates off did not block the queued update.");
        }
    }

    private static void FailedUpdate()
    {
        FakeEngine engine = new FakeEngine { UpdateError = new InvalidOperationException("Simulated installer failure") };
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Await(InvokeTask(form, "CheckUpdates", true));
            Assert(engine.UpdateCalls == 1 && !Field<bool>(form, "busy"), "Failed update left a busy state or retried automatically.");
            Assert(Field<Button>(form, "download").Enabled && !Field<Button>(form, "cancel").Enabled, "Failed updater left download controls locked.");
            Assert(Field<Label>(form, "status").Text == "Couldn't update downloader", "Failed installer was reported as successful.");
        }
    }

    private static void EnabledDuringDownload()
    {
        FakeEngine engine = new FakeEngine { DownloadGate = new TaskCompletionSource<bool>() };
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Task downloading = InvokeTask(form, "Download");
            Field<CheckBox>(form, "autoUpdate").Checked = true;
            Application.DoEvents();
            Assert(engine.CheckCalls == 0 && engine.UpdateCalls == 0, "Enabling automatic updates interrupted the download.");
            engine.DownloadGate.SetResult(true);
            Await(downloading);
            Assert(engine.CheckCalls >= 1 && engine.UpdateCalls == 1, "Enabling automatic updates while busy did not schedule a fresh check after completion.");
        }
    }

    private static void EnabledDuringManualCheck()
    {
        FakeEngine engine = new FakeEngine();
        TaskCompletionSource<UpdateInfo> gate = new TaskCompletionSource<UpdateInfo>();
        engine.Checks.Enqueue(gate.Task);
        using (MainForm form = OpenMain(engine, new AppSettings { AutoUpdate = false }))
        {
            Task checking = InvokeTask(form, "CheckUpdates", false);
            Field<CheckBox>(form, "autoUpdate").Checked = true;
            Application.DoEvents();
            Assert(engine.CheckCalls == 1 && engine.UpdateCalls == 0, "Enabling auto-update started a duplicate check.");
            gate.SetResult(engine.Release());
            Await(checking);
            Assert(engine.UpdateCalls == 1, "Automatic-update intent was lost while a manual check was in flight.");
        }
    }

    private static void LateProgress()
    {
        FakeEngine engine = new FakeEngine { Latest = "2026.10.26" };
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Field<TextBox>(form, "link").Text = "https://example.invalid/fixture.mp4";
            Await(InvokeTask(form, "Download"));
            engine.DownloadProgress.Report(new DownloadProgress { Stage = "Downloading", Detail = "Late old message", Percent = 17 });
            Application.DoEvents();
            Assert(Field<Label>(form, "status").Text == "Download complete" && Field<Label>(form, "percent").Text == "100%", "Stale progress replaced completion state.");
        }
    }

    private static void PendingUpdateClosing()
    {
        FakeEngine engine = new FakeEngine();
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            SetField(form, "updateInfo", engine.Release());
            SetField(form, "closing", true);
            Await(InvokeTask(form, "TryAutomaticUpdate"));
            Assert(engine.UpdateCalls == 0, "A pending auto-update started while closing.");
            SetField(form, "allowClose", true);
        }
    }

    private static void CloseDuringSuccessfulCheck()
    {
        CloseDuringCheck(false);
    }

    private static void CloseDuringFailedCheck()
    {
        CloseDuringCheck(true);
    }

    private static void CloseDuringCheck(bool fail)
    {
        FakeEngine engine = new FakeEngine();
        TaskCompletionSource<UpdateInfo> gate = new TaskCompletionSource<UpdateInfo>();
        engine.Checks.Enqueue(gate.Task);
        using (MainForm form = OpenMain(engine, new AppSettings()))
        {
            Task checking = InvokeTask(form, "CheckUpdates", true);
            Label label = Field<Label>(form, "status");
            form.Close();
            Assert(form.IsDisposed, "Idle form did not close while the update check was pending.");
            string disposedText = label.Text;
            if (fail) gate.SetException(new InvalidOperationException("Late check failure after close"));
            else gate.SetResult(engine.Release());
            Await(checking);
            Assert(engine.UpdateCalls == 0, "An update started after the form closed.");
            Assert(label.Text == disposedText, "The update check mutated a disposed label after close.");
        }
    }

    private static void SitesSearch()
    {
        FakeEngine engine = new FakeEngine();
        List<string> entries = new List<string>();
        for (int i = 0; i < 2200; i++) entries.Add("FixtureSite" + i.ToString("D4"));
        entries.Add("YouTube: videos");
        entries.Add("youtube:playlist: playlists");
        entries.Add("Vimeo: videos");
        engine.Sites = entries.ToArray();
        using (SitesForm form = OpenSites(engine))
        {
            Await(form.ReloadAsync());
            ListBox list = Field<ListBox>(form, "list");
            TextBox search = Field<TextBox>(form, "search");
            Assert(list.Items.Count == entries.Count, "Supported-sites list was truncated.");
            search.Text = "  YOUTUBE  ";
            Assert(list.Items.Count == 2, "Site search was not trimmed and case-insensitive.");
            search.Text = "no-such-platform-for-check";
            Assert(list.Items.Count == 0 && Field<Label>(form, "count").Text.StartsWith("No matches."), "No-match search did not show a useful empty state.");
            search.Text = "";
            Assert(list.Items.Count == entries.Count, "Clearing search did not restore the full list.");
        }
    }

    private static void SitesRetry()
    {
        FakeEngine engine = new FakeEngine { SitesError = new InvalidOperationException("Simulated sites failure") };
        using (SitesForm form = OpenSites(engine))
        {
            Await(form.ReloadAsync());
            Assert(Field<Button>(form, "reload").Enabled && Field<Label>(form, "count").Text.StartsWith("Couldn't load sites."), "Failed site load did not allow retry.");
            engine.SitesError = null;
            engine.Sites = new string[] { "YouTube", "Vimeo" };
            Await(form.ReloadAsync());
            Assert(Field<ListBox>(form, "list").Items.Count == 2, "Reload did not recover from a previous failure.");
        }
    }

    private static void SitesCloseDuringLoad()
    {
        FakeEngine engine = new FakeEngine { SitesGate = new TaskCompletionSource<string[]>() };
        using (SitesForm form = OpenSites(engine))
        {
            Task loading = form.ReloadAsync();
            Label label = Field<Label>(form, "count");
            form.Close();
            string disposedText = label.Text;
            engine.SitesGate.SetResult(new string[] { "YouTube" });
            Await(loading);
            Assert(form.IsDisposed && label.Text == disposedText, "Late site load changed disposed controls.");
        }
    }

    private static MainForm OpenMain(FakeEngine engine, AppSettings settings)
    {
        return OpenMain(engine, settings, null);
    }

    private static MainForm OpenMain(FakeEngine engine, AppSettings settings, IAppUpdater appUpdater)
    {
        MainForm form = new MainForm(engine, settings, null, appUpdater);
        form.PreviewMode = true;
        ShowHidden(form);
        return form;
    }

    private static SitesForm OpenSites(FakeEngine engine)
    {
        SitesForm form = new SitesForm(engine);
        form.PreviewMode = true;
        ShowHidden(form);
        return form;
    }

    private static void ShowHidden(Form form)
    {
        form.StartPosition = FormStartPosition.Manual;
        form.Location = new Point(-10000, -10000);
        form.ShowInTaskbar = false;
        form.Show();
        Application.DoEvents();
    }

    private static T Field<T>(object target, string name)
    {
        return (T)target.GetType().GetField(name, Private).GetValue(target);
    }

    private static void SetField(object target, string name, object value)
    {
        target.GetType().GetField(name, Private).SetValue(target, value);
    }

    private static Task InvokeTask(object target, string name, params object[] arguments)
    {
        try { return (Task)target.GetType().GetMethod(name, Private).Invoke(target, arguments); }
        catch (TargetInvocationException ex) { throw ex.InnerException; }
    }

    private static void Await(Task task)
    {
        PumpUntil(delegate { return task.IsCompleted; });
        task.GetAwaiter().GetResult();
        Application.DoEvents();
    }

    private static void PumpUntil(Func<bool> condition)
    {
        Stopwatch timeout = Stopwatch.StartNew();
        while (!condition())
        {
            if (timeout.ElapsedMilliseconds > 5000) throw new TimeoutException("GUI task did not complete within five seconds.");
            Application.DoEvents();
            Thread.Sleep(5);
        }
    }

    private static void Run(string description, Action action)
    {
        if (selected != null && description.IndexOf(selected, StringComparison.OrdinalIgnoreCase) < 0) return;
        try { action(); Console.WriteLine("PASS " + description); }
        catch (Exception ex) { failures++; Console.Error.WriteLine("FAIL " + description + ": " + ex); }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private sealed class FakeAppUpdater : IAppUpdater
    {
        public string Version = "1.2.0";
        public int CheckCalls, StageCalls, LaunchCalls;
        public TaskCompletionSource<AppRelease> CheckGate;
        public TaskCompletionSource<string> StageGate;
        public Exception StageError, LaunchError;
        public string LaunchedStage;
        public CancellationToken StageToken;

        public AppRelease Release() { return new AppRelease { Version = Version, UpdateAvailable = true }; }
        public Task<AppRelease> CheckAsync(CancellationToken token)
        {
            CheckCalls++;
            return CheckGate == null ? Task.FromResult(Release()) : CheckGate.Task;
        }
        public Task<string> StageAsync(AppRelease release, IProgress<DownloadProgress> progress, CancellationToken token)
        {
            StageCalls++;
            StageToken = token;
            if (StageError != null)
            {
                TaskCompletionSource<string> failure = new TaskCompletionSource<string>();
                failure.SetException(StageError);
                return failure.Task;
            }
            return StageGate == null ? Task.FromResult("verified-test-stage") : StageGate.Task;
        }
        public void LaunchApply(string stage)
        {
            LaunchCalls++;
            LaunchedStage = stage;
            if (LaunchError != null) throw LaunchError;
        }
    }

    private sealed class FakeEngine : IDownloaderEngine
    {
        public string Current = "2026.10.26";
        public string Latest = "2026.11.15";
        public int DownloadCalls, UpdateCalls, CheckCalls;
        public bool InstallerLags;
        public Exception UpdateError, SitesError, DownloadError;
        public Queue<Task<UpdateInfo>> Checks = new Queue<Task<UpdateInfo>>();
        public TaskCompletionSource<bool> DownloadGate;
        public TaskCompletionSource<bool> UpdateGate;
        public TaskCompletionSource<string[]> SitesGate;
        public string[] Sites = new string[0];
        public IProgress<DownloadProgress> DownloadProgress;
        public DownloadRequest LastRequest;
        public CancellationToken DownloadToken;

        public UpdateInfo Release() { return new UpdateInfo { InstalledVersion = Current, LatestVersion = Latest, UpdateAvailable = Current != Latest }; }
        public string FindYtDlp() { return "fake-yt-dlp.exe"; }
        public Task<string> GetVersionAsync(CancellationToken token) { token.ThrowIfCancellationRequested(); return Task.FromResult(Current); }
        public Task<UpdateInfo> CheckUpdatesAsync(CancellationToken token) { CheckCalls++; return Checks.Count > 0 ? Checks.Dequeue() : Task.FromResult(Release()); }
        public Task<string[]> ListSupportedSitesAsync(CancellationToken token) { return SitesGate != null ? SitesGate.Task : SitesError != null ? Fault<string[]>(SitesError) : Task.FromResult(Sites); }
        public Task DownloadAsync(DownloadRequest request, IProgress<DownloadProgress> progress, CancellationToken token)
        {
            DownloadCalls++;
            DownloadProgress = progress;
            LastRequest = request;
            DownloadToken = token;
            return DownloadGate != null ? DownloadGate.Task : DownloadError != null ? Fault<bool>(DownloadError) : Task.FromResult(true);
        }
        public Task UpdateAsync(IProgress<DownloadProgress> progress, CancellationToken token)
        {
            UpdateCalls++;
            if (UpdateError != null) return Fault<bool>(UpdateError);
            if (!InstallerLags) Current = Latest;
            return UpdateGate == null ? Task.FromResult(true) : UpdateGate.Task;
        }
        private static Task<T> Fault<T>(Exception error)
        {
            TaskCompletionSource<T> source = new TaskCompletionSource<T>();
            source.SetException(error);
            return source.Task;
        }
    }
}
