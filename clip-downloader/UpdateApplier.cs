using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;

namespace ClipDownloader
{
    internal static class UpdateApplier
    {
        public static int Main(string[] args)
        {
            string stage = null;
            string app = null;
            UpdateJob job = null;
            bool parentExited = false;
            bool recoveryTargetValidated = false;
            bool parentWaitStarted = false;
            try
            {
                if (args.Length != 2 || args[0] != "--apply") return 2;
                stage = Path.GetFullPath(args[1]).TrimEnd(Path.DirectorySeparatorChar);
                string ownDirectory = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd(Path.DirectorySeparatorChar);
                if (!String.Equals(stage, ownDirectory, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The update helper must run from its staging directory.");
                job = AppUpdateProtocol.Serializer().Deserialize<UpdateJob>(ReadLimited(Path.Combine(stage, "job.json")));
                if (job == null || job.ParentId <= 0 || job.ParentStartUtcTicks <= 0 || String.IsNullOrWhiteSpace(job.InstallDirectory)) throw new InvalidDataException("The update job is invalid.");
                string install = Path.GetFullPath(job.InstallDirectory).TrimEnd(Path.DirectorySeparatorChar);
                if (install.StartsWith(stage + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || stage.StartsWith(install + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                    || String.Equals(install, stage, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The update staging and application folders must be separate.");
                app = Path.Combine(install, "Clip Downloader.exe");
                if (!File.Exists(app) || !String.Equals(Path.GetFullPath(job.ParentExecutable), app, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The application target is invalid.");
                recoveryTargetValidated = true;
                Version current = AppUpdateProtocol.ParseVersion(AssemblyName.GetAssemblyName(app).Version.ToString());
                AppRelease release = AppUpdateProtocol.ReadRelease(ReadLimited(Path.Combine(stage, "release.json")), AppUpdateConfig.PublicKeyXml,
                    new Uri(AppUpdateConfig.FeedUrl), current, false);
                if (!release.UpdateAvailable) throw new InvalidDataException("The update would not advance the installed application version.");
                string package = Path.Combine(stage, "package.zip");
                AppUpdateProtocol.VerifyPackage(package, release);
                AppUpdateProtocol.ValidateArchive(package);
                AppUpdateProtocol.VerifyApplicationVersion(package, release, stage);
                parentWaitStarted = true;
                WaitForParent(job);
                parentExited = true;
                ApplyFiles(package, install, stage, null);
                foreach (string name in new string[] { "package.zip", "release.json", "job.json", "result.txt", "error.txt" }) { try { File.Delete(Path.Combine(stage, name)); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
                File.WriteAllText(Path.Combine(stage, "result.txt"), "Updated Clip Downloader to " + release.Version);
                Launch(app);
                return 0;
            }
            catch (Exception ex)
            {
                if (stage != null) { try { File.WriteAllText(Path.Combine(stage, "error.txt"), ex.ToString()); } catch { } }
                // The GUI exits as soon as the helper starts. A bad/changed staged release can
                // fail verification before the normal wait, so still wait for the exact parent
                // and reopen the unchanged app. A PID/start/path mismatch never authorizes this.
                if (recoveryTargetValidated && !parentWaitStarted)
                {
                    try { WaitForParent(job); parentExited = true; } catch { }
                }
                if (parentExited && app != null && File.Exists(app)) { try { Launch(app); } catch { } }
                return 1;
            }
        }

        internal static void WaitForParent(UpdateJob job)
        {
            Process parent;
            try { parent = Process.GetProcessById(job.ParentId); }
            catch (ArgumentException) { return; }
            using (parent)
            {
                try
                {
                    if (parent.HasExited) return;
                    if (parent.StartTime.ToUniversalTime().Ticks != job.ParentStartUtcTicks
                        || !String.Equals(Path.GetFullPath(parent.MainModule.FileName), Path.GetFullPath(job.ParentExecutable), StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("The update parent process identity no longer matches.");
                    if (!parent.WaitForExit(30000)) throw new TimeoutException("The app did not close in time. The update was not installed.");
                }
                catch (InvalidOperationException) { if (!parent.HasExited) throw; }
                catch (Win32Exception) { if (!parent.HasExited) throw; }
                // .NET Framework can lose the process module while it is being queried.
                // This is only an exit race if the process handle confirms it has exited.
                catch (NullReferenceException) { if (!parent.HasExited) throw; }
            }
        }

        internal static void ApplyFiles(string package, string install, string stage, Action<int> beforeReplace)
        {
            // Refuse junction/reparse targets; settings, tools and user media are never enumerated or removed.
            if ((File.GetAttributes(install) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("The application folder cannot be a redirected link during an update.");
            string extracted = Path.Combine(stage, "extracted-" + Guid.NewGuid().ToString("N"));
            string backups = Path.Combine(stage, "backup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(extracted);
            Directory.CreateDirectory(backups);
            AppUpdateProtocol.ExtractArchive(package, extracted);
            Dictionary<string, bool> existed = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            foreach (string name in AppUpdateProtocol.FileNames)
            {
                string target = Path.Combine(install, name);
                bool present = File.Exists(target);
                existed[name] = present;
                if (present)
                {
                    if ((File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException("An application update target is a redirected link.");
                    File.Copy(target, Path.Combine(backups, name), false);
                }
            }
            List<string> replaced = new List<string>();
            try
            {
                for (int i = 0; i < AppUpdateProtocol.FileNames.Length; i++)
                {
                    string name = AppUpdateProtocol.FileNames[i];
                    if (beforeReplace != null) beforeReplace(i);
                    string target = Path.Combine(install, name);
                    // A same-directory temporary replacement makes each individual file swap atomic.
                    string temporary = Path.Combine(install, ".clip-update-" + Guid.NewGuid().ToString("N") + ".tmp");
                    try
                    {
                        File.Copy(Path.Combine(extracted, name), temporary, false);
                        if (existed[name]) File.Replace(temporary, target, null);
                        else File.Move(temporary, target);
                        replaced.Add(name);
                    }
                    finally { try { File.Delete(temporary); } catch { } }
                }
                try { Directory.Delete(extracted, true); } catch { }
                try { Directory.Delete(backups, true); } catch { }
            }
            catch (Exception failure)
            {
                List<Exception> restoreErrors = new List<Exception>();
                for (int i = replaced.Count - 1; i >= 0; i--)
                {
                    string name = replaced[i], target = Path.Combine(install, name);
                    try
                    {
                        if (existed[name]) File.Copy(Path.Combine(backups, name), target, true);
                        else File.Delete(target);
                    }
                    catch (Exception restore) { restoreErrors.Add(restore); }
                }
                if (restoreErrors.Count > 0) { restoreErrors.Insert(0, failure); throw new AggregateException("The update failed and not every file could be restored. Backups are retained in " + backups, restoreErrors); }
                throw;
            }
        }

        private static string ReadLimited(string path)
        {
            FileInfo file = new FileInfo(path);
            if (!file.Exists || file.Length > 65536) throw new InvalidDataException("The update data is missing or too large.");
            return File.ReadAllText(path);
        }

        private static void Launch(string app)
        {
            using (Process started = Process.Start(new ProcessStartInfo(app) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(app) })) { }
        }
    }
}
