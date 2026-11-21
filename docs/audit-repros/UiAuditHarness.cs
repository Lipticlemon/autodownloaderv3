using System;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using ClipDownloader;

internal static class UiAuditHarness
{
    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);

    [STAThread]
    private static int Main(string[] args)
    {
        SetThreadDpiAwarenessContext(new IntPtr(args.Length > 0 ? -4 : -1));
        Application.EnableVisualStyles();
        using (MainForm form = new MainForm(new FakeEngine(), new AppSettings { AutoUpdate = false }, null))
        {
            form.PreviewMode = true;
            form.StartPosition = FormStartPosition.Manual;
            form.Location = new Point(-10000, -10000);
            form.ShowInTaskbar = false;
            form.Show();
            Application.DoEvents();
            using (Graphics graphics = form.CreateGraphics()) Console.WriteLine("DPI=" + graphics.DpiX);
            Console.WriteLine("InitialWindow=" + form.Size + "; Client=" + form.ClientSize + "; Minimum=" + form.MinimumSize);
            form.Size = new Size(800, 728);
            Application.DoEvents();
            BindingFlags flags = BindingFlags.NonPublic | BindingFlags.Instance;
            Button sites = (Button)typeof(MainForm).GetField("sites", flags).GetValue(form);
            Button updates = (Button)typeof(MainForm).GetField("updates", flags).GetValue(form);
            int sitesTop = sites.PointToScreen(Point.Empty).Y - form.Top;
            int sitesBottom = sites.PointToScreen(new Point(0, sites.Height)).Y - form.Top;
            int updatesBottom = updates.PointToScreen(new Point(0, updates.Height)).Y - form.Top;
            Console.WriteLine("RequestedWindowHeight=728; ActualWindow=" + form.Size + "; SupportedSitesTop=" + sitesTop + "; SupportedSitesBottom=" + sitesBottom + "; UpdatesBottom=" + updatesBottom);
            bool overflow = form.Height > 728 && sitesBottom > 728;
            Console.WriteLine("1366x768 viewport with40px taskbar: footerInaccessible=" + overflow);
            return overflow ? 0 : 1;
        }
    }

    private sealed class FakeEngine : IDownloaderEngine
    {
        public string FindYtDlp() { return "fixture.exe"; }
        public Task<string> GetVersionAsync(CancellationToken token) { return Task.FromResult("2026.10.26"); }
        public Task<UpdateInfo> CheckUpdatesAsync(CancellationToken token) { return Task.FromResult(new UpdateInfo { InstalledVersion = "2026.10.26", LatestVersion = "2026.10.26" }); }
        public Task<string[]> ListSupportedSitesAsync(CancellationToken token) { return Task.FromResult(new string[0]); }
        public Task DownloadAsync(DownloadRequest request, IProgress<DownloadProgress> progress, CancellationToken token) { return Task.FromResult(true); }
        public Task UpdateAsync(IProgress<DownloadProgress> progress, CancellationToken token) { return Task.FromResult(true); }
    }
}
