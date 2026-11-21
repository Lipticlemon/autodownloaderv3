using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Clip Downloader")]
[assembly: AssemblyDescription("Desktop video downloader")]

namespace ClipDownloader
{
    internal static class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object sender, System.Threading.ThreadExceptionEventArgs e)
            {
                MessageBox.Show(e.Exception.Message, "Clip Downloader", MessageBoxButtons.OK, MessageBoxIcon.Error);
            };
            if (!LicenseGate.Show()) return;
            using (MainForm form = new MainForm())
            {
                if (args.Length == 2 && args[0] == "--render-preview")
                {
                    form.StartPosition = FormStartPosition.Manual;
                    form.Location = new Point(-10000, -10000);
                    form.ShowInTaskbar = false;
                    form.PreviewMode = true;
                    form.Show();
                    Application.DoEvents();
                    using (Bitmap bitmap = new Bitmap(form.Width, form.Height))
                    {
                        form.DrawToBitmap(bitmap, new Rectangle(Point.Empty, bitmap.Size));
                        bitmap.Save(Path.GetFullPath(args[1]), System.Drawing.Imaging.ImageFormat.Png);
                    }
                    return;
                }
                Application.Run(form);
            }
        }
    }

    public sealed class MainForm : Form
    {
        public bool PreviewMode;
        private readonly IDownloaderEngine engine;
        private readonly IAppUpdater appUpdater;
        private readonly AppSettings settings;
        private readonly string settingsPath;
        private readonly System.Windows.Forms.Timer updateTimer = new System.Windows.Forms.Timer();
        private readonly System.Windows.Forms.Timer preferenceTimer = new System.Windows.Forms.Timer();
        private bool cloudEnabled, cloudChecking, cloudApplying, cloudPending;
        private readonly ToolTip toolTips = new ToolTip();
        private string folder;
        private readonly Color ink = Color.FromArgb(24, 30, 46);
private readonly Color muted = Color.FromArgb(93, 102, 122);
private readonly Color accent = Color.FromArgb(89, 65, 193);
private readonly Color accentLight = Color.FromArgb(117, 87, 232);
private readonly Color canvas = Color.FromArgb(243, 245, 250);
private readonly Color border = Color.FromArgb(214, 220, 232);
        private TextBox link, fileName;
        private ComboBox quality, folderSlot;
        private TabControl platformTabs;
        private Label linkLabel;
        private int platformIndex;
        private readonly string[] platformLinks = new string[4], platformNames = new string[4];
        private CheckBox playlist;
        private Button download, paste, cancel, updates, open, sites, changeFolder, renameSlot, appUpdates;
        private CheckBox autoUpdate, autoUpdateApp;
        private Label status, detail, percent, destination, appVersion;
        private TextBox logs;
        private LinkLabel details;
        private ProgressView bar;
        private CancellationTokenSource operation;
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private UpdateInfo updateInfo;
        private bool busy, checking, closing, detailsOpen, allowClose, changingPreference, changingFolderSlot;
        private int operationSerial;
        private SitesForm sitesWindow;
        private Icon ownedIcon;
        private bool pendingAutoCheck;
        private bool appChecking, appApplying, pendingAppCheck, pendingAppAutomatic;
        private AppRelease appRelease;
        private Panel viewport;

        public MainForm() : this(new DownloaderEngine(), AppPaths.LoadSettings(), AppPaths.SettingsPath, new AppUpdateEngine()) { cloudEnabled = true; }

        public MainForm(IDownloaderEngine engine, AppSettings settings, string settingsPath) : this(engine, settings, settingsPath, null) { }

        public MainForm(IDownloaderEngine engine, AppSettings settings, string settingsPath, IAppUpdater appUpdater)
        {
            if (engine == null) throw new ArgumentNullException("engine");
            this.engine = engine;
            this.appUpdater = appUpdater;
            this.settings = settings ?? new AppSettings();
            this.settingsPath = settingsPath;
            if (this.settings.FolderSlots == null || this.settings.FolderSlots.Length != 5) this.settings.FolderSlots = new string[5];
            if (this.settings.FolderSlotNames == null || this.settings.FolderSlotNames.Length != 5) this.settings.FolderSlotNames = AppSettings.DefaultSlotNames();
            if (this.settings.SelectedFolderSlot < 0 || this.settings.SelectedFolderSlot >= 5) this.settings.SelectedFolderSlot = 0;
            this.settings.FolderSlots[this.settings.SelectedFolderSlot] = this.settings.DownloadFolder;
            folder = String.IsNullOrWhiteSpace(this.settings.DownloadFolder) ? AppPaths.DefaultDownloadFolder : this.settings.DownloadFolder;
            SuspendLayout();
            Text = "Clip Downloader";
            Font = new Font("Segoe UI", 10F);
            BackColor = canvas;
            ForeColor = ink;
            ClientSize = new Size(860, 760);
            MinimumSize = new Size(650, 420);
            StartPosition = FormStartPosition.CenterScreen;
            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
            if (File.Exists(iconPath)) { ownedIcon = new Icon(iconPath); Icon = ownedIcon; }

            TableLayoutPanel shell = new TableLayoutPanel();
            viewport = new Panel { Dock = DockStyle.Fill, AutoScroll = true, Margin = Padding.Empty };
            Controls.Add(viewport);
            shell.Dock = DockStyle.Top;
            shell.Height = 860;
            shell.Padding = new Padding(28, 22, 28, 18);
            shell.ColumnCount = 1;
            shell.RowCount = 4;
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 64));
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 416));
            shell.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 156));
            viewport.Controls.Add(shell);

            Panel header = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty };
            LogoView logo = new LogoView { Size = new Size(44, 44), Location = new Point(0, 4), Accent = accent }; header.Controls.Add(logo); Label heading = new Label { Text = "Clip Downloader", Font = new Font("Segoe UI", 21F, FontStyle.Bold), AutoSize = true, Location = new Point(58, 0) }; header.Controls.Add(heading); header.Controls.Add(LabelAt("Paste a link. Save your next clip.", 59, 37, 600, 24, 10, false)); VersionBadge versionBadge = new VersionBadge { Text = "v" + typeof(MainForm).Assembly.GetName().Version.ToString(3), Anchor = AnchorStyles.Top | AnchorStyles.Right, Size = new Size(76, 26), Location = new Point(header.ClientSize.Width - 76, 12) }; header.Controls.Add(versionBadge);
            shell.Controls.Add(header, 0, 0);

            TableLayoutPanel input = new TableLayoutPanel();
            input.Dock = DockStyle.Fill;
            input.BackColor = Color.Transparent; input.Padding = Padding.Empty; input.Margin = Padding.Empty;
            input.ColumnCount = 1;
            input.RowCount = 8;
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 48));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 26));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 52));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 26));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 46));
            input.RowStyles.Add(new RowStyle(SizeType.Absolute, 38));
            input.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            CardPanel inputCard = new CardPanel { Dock = DockStyle.Fill, Padding = new Padding(24, 18, 24, 18), Margin = new Padding(0, 0, 0, 16) }; inputCard.Controls.Add(input); shell.Controls.Add(inputCard, 0, 1);
            platformTabs = new CleanTabControl(accent, ink, muted) { Dock = DockStyle.Fill, Margin = new Padding(0, 0, 0, 8), AccessibleName = "Video platform", ItemSize = new Size(112, 34), SizeMode = TabSizeMode.Fixed };
            foreach (string title in new string[] { "All", "Instagram", "YouTube", "TikTok" }) platformTabs.TabPages.Add(new TabPage(title));
            input.Controls.Add(platformTabs, 0, 0);
            linkLabel = new Label { Text = "Video or playlist link", AutoSize = true, Font = new Font(Font, FontStyle.Bold), Margin = Padding.Empty };
            input.Controls.Add(linkLabel, 0, 1);

            TableLayoutPanel linkRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Margin = Padding.Empty };
            linkRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            linkRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 84));
            link = new TextBox { Dock = DockStyle.Fill, Font = new Font("Segoe UI", 12F), Margin = new Padding(0, 3, 10, 6), AccessibleName = "Video or playlist link", TabIndex = 0 };
            link.BorderStyle = BorderStyle.None; link.BackColor = Color.White; linkRow.Controls.Add(new InputFrame(link, border, accent) { Dock = DockStyle.Fill, Margin = new Padding(0, 2, 10, 8) }, 0, 0);
            paste = MakeButton("Paste", false);
            paste.Dock = DockStyle.Fill;
            paste.Margin = new Padding(0, 2, 0, 8);
            paste.TabIndex = 1;
            paste.Click += delegate { try { if (Clipboard.ContainsText()) { link.Text = Clipboard.GetText().Trim(); link.Focus(); } } catch (Exception e) { ShowProblem("Couldn't read the clipboard", e); } };
            linkRow.Controls.Add(paste, 1, 0);
            input.Controls.Add(linkRow, 0, 2);

            FlowLayoutPanel nameLabels = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, Margin = Padding.Empty };
            nameLabels.Controls.Add(new Label { Text = "File name (optional)", Font = new Font(Font, FontStyle.Bold), AutoSize = true, Margin = new Padding(0, 0, 12, 0) });
            nameLabels.Controls.Add(new Label { Text = "Leave blank to use the video title.", ForeColor = muted, AutoSize = true, Margin = Padding.Empty });
            input.Controls.Add(nameLabels, 0, 3);
            fileName = new TextBox { Dock = DockStyle.Fill, MaxLength = 160, Margin = new Padding(0, 2, 0, 7), AccessibleName = "Video file name (optional)", TabIndex = 2 };
            toolTips.SetToolTip(fileName, "Type a name; the video extension is added automatically. Existing names get a number. Playlist videos get distinct names.");
            fileName.BorderStyle = BorderStyle.None; fileName.BackColor = Color.White; input.Controls.Add(new InputFrame(fileName, border, accent) { Dock = DockStyle.Fill, Margin = new Padding(0, 2, 0, 8) }, 0, 4);
            platformTabs.SelectedIndexChanged += delegate {
                if (platformTabs.SelectedIndex < 0) return;
                platformLinks[platformIndex] = link.Text; platformNames[platformIndex] = fileName.Text;
                platformIndex = platformTabs.SelectedIndex;
                link.Text = platformLinks[platformIndex] ?? ""; fileName.Text = platformNames[platformIndex] ?? "";
                linkLabel.Text = platformIndex == 0 ? "Video or playlist link" : platformTabs.SelectedTab.Text + " video link";
            };

            FlowLayoutPanel options = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, Margin = Padding.Empty };
            options.Controls.Add(new Label { Text = "Quality", AutoSize = true, Margin = new Padding(0, 9, 10, 0), ForeColor = muted });
            quality = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 150, Margin = new Padding(0, 4, 24, 0), AccessibleName = "Download quality", TabIndex = 3 };
            quality.Items.AddRange(new object[] { "Best available", "Up to 1080p", "Up to 720p" });
            quality.SelectedIndex = this.settings.QualityIndex >= 0 && this.settings.QualityIndex <= 2 ? this.settings.QualityIndex : 0;
            quality.SelectedIndexChanged += delegate { if (!cloudApplying) { this.settings.QualityIndex = quality.SelectedIndex; this.settings.CloudDirtyMask |= 1; if (SaveSettings()) QueueCloudSync(); } };
            options.Controls.Add(quality);
            playlist = new CheckBox { Text = "Whole playlist", AutoSize = true, Margin = new Padding(0, 8, 0, 0), TabIndex = 4 };
            options.Controls.Add(playlist);
            input.Controls.Add(options, 0, 5);

            TableLayoutPanel folderRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 5, Margin = Padding.Empty };
            folderRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 140));
            folderRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 76));
            folderRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            folderRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 120));
            folderRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 98));
            folderSlot = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill, Margin = new Padding(0, 0, 8, 0), AccessibleName = "Saved folder slot" };
            folderSlot.DropDownWidth = 260;
            folderSlot.Items.AddRange(this.settings.FolderSlotNames);
            folderSlot.SelectedIndex = this.settings.SelectedFolderSlot;
            folderSlot.SelectedIndexChanged += delegate { ChangeFolderSlot(); };
            toolTips.SetToolTip(folderSlot, this.settings.FolderSlotNames[this.settings.SelectedFolderSlot] + " — choose a saved folder, or use Rename to change its name.");
            folderRow.Controls.Add(folderSlot, 0, 0);
            renameSlot = MakeButton("Rename", false);
            renameSlot.Dock = DockStyle.Fill;
            renameSlot.Margin = new Padding(0, 0, 8, 0);
            renameSlot.AccessibleName = "Rename selected folder slot";
            renameSlot.Click += delegate { PromptRenameSlot(); };
            folderRow.Controls.Add(renameSlot, 1, 0);
            destination = new Label { Text = "Save to  " + folder, AutoEllipsis = true, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, ForeColor = muted, AccessibleName = "Download folder: " + folder, Margin = Padding.Empty };
            toolTips.SetToolTip(destination, folder);
            folderRow.Controls.Add(destination, 2, 0);
            open = MakeButton("Open folder", false);
            open.Dock = DockStyle.Fill;
            open.Margin = new Padding(0, 0, 0, 0);
            open.TabIndex = 5;
            open.Click += delegate { OpenFolder(); };
            folderRow.Controls.Add(open, 3, 0);
            changeFolder = MakeButton("Change", false);
            changeFolder.Dock = DockStyle.Fill;
            changeFolder.Margin = new Padding(8, 0, 0, 0);
            changeFolder.TabIndex = 6;
            changeFolder.Click += delegate { ChooseFolder(); };
            folderRow.Controls.Add(changeFolder, 4, 0);
            input.Controls.Add(folderRow, 0, 6);

            FlowLayoutPanel actions = new FlowLayoutPanel { Dock = DockStyle.Fill, Margin = new Padding(0, 13, 0, 0), WrapContents = false };
            download = MakeButton("Download video", true);
            download.Size = new Size(184, 40);
            download.TabIndex = 7;
            download.Click += async delegate { await Download(); };
            actions.Controls.Add(download);
            cancel = MakeButton("Cancel", false);
            cancel.Size = new Size(96, 40);
            cancel.Margin = new Padding(10, 0, 0, 0);
            cancel.Enabled = false;
            cancel.TabIndex = 8;
            cancel.Click += delegate { if (operation != null) { cancel.Enabled = false; status.Text = "Cancelling…"; operation.Cancel(); } };
            actions.Controls.Add(cancel);
            input.Controls.Add(actions, 0, 7);
            AcceptButton = download;

            TableLayoutPanel progress = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 5, Margin = Padding.Empty };
            progress.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            progress.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 70));
            progress.RowStyles.Add(new RowStyle(SizeType.Absolute, 28));
            progress.RowStyles.Add(new RowStyle(SizeType.Absolute, 16));
            progress.RowStyles.Add(new RowStyle(SizeType.Absolute, 36));
            progress.RowStyles.Add(new RowStyle(SizeType.Absolute, 25));
            progress.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            status = new Label { Text = "Ready when you are", Dock = DockStyle.Fill, Font = new Font("Segoe UI", 12F, FontStyle.Bold), Margin = Padding.Empty, AutoEllipsis = true };
            percent = new Label { Text = "", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleRight, ForeColor = muted };
            progress.Controls.Add(status, 0, 0);
            progress.Controls.Add(percent, 1, 0);
            bar = new ProgressView { Dock = DockStyle.Fill, Accent = accent, Margin = new Padding(0, 3, 0, 3) };
            progress.Controls.Add(bar, 0, 1);
            progress.SetColumnSpan(bar, 2);
            detail = new Label { Text = "Paste a link above to start downloading.", ForeColor = muted, Dock = DockStyle.Fill, Margin = new Padding(0, 5, 0, 0), AutoEllipsis = true };
            progress.Controls.Add(detail, 0, 2);
            progress.SetColumnSpan(detail, 2);
            details = new LinkLabel { Text = "Show details", AutoSize = true, LinkColor = accent, ActiveLinkColor = accent, Margin = Padding.Empty, TabIndex = 9 };
            details.LinkClicked += delegate { detailsOpen = !detailsOpen; logs.Visible = detailsOpen; details.Text = detailsOpen ? "Hide details" : "Show details"; };
            progress.Controls.Add(details, 0, 3);
            logs = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, Visible = false, BackColor = Color.White, BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 9F), AccessibleName = "Download details", TabIndex = 10 };
            progress.Controls.Add(logs, 0, 4);
            logs.BackColor = Color.FromArgb(20, 24, 36); logs.ForeColor = Color.FromArgb(220, 226, 240); logs.BorderStyle = BorderStyle.None; logs.Font = new Font("Consolas", 9F); progress.SetColumnSpan(logs, 2);
            progress.BackColor = Color.Transparent; CardPanel progressCard = new CardPanel { Dock = DockStyle.Fill, Padding = new Padding(22, 14, 22, 14), Margin = new Padding(0, 0, 0, 16) }; progressCard.Controls.Add(progress); shell.Controls.Add(progressCard, 0, 2);

            TableLayoutPanel footer = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 3, Padding = new Padding(0, 12, 0, 0), Margin = Padding.Empty };
            footer.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            footer.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 190));
            footer.RowStyles.Add(new RowStyle(SizeType.Absolute, 38));
            footer.RowStyles.Add(new RowStyle(SizeType.Absolute, 38));
            footer.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            updates = MakeButton("Check for updates", false);
            updates.Dock = DockStyle.Fill;
            updates.Margin = Padding.Empty;
            updates.TabIndex = 13;
            updates.Click += async delegate { if (updateInfo != null && updateInfo.UpdateAvailable) await UpdateDownloader(); else await CheckUpdates(true); };
            footer.Controls.Add(updates, 1, 0);
            autoUpdate = new CheckBox { Text = "Auto-update downloader", Checked = this.settings.AutoUpdate, AutoSize = true, Dock = DockStyle.Left, Margin = new Padding(0, 12, 0, 0), TabIndex = 11 };
            toolTips.SetToolTip(autoUpdate, "Checks at startup and every 6 hours while open. Installs available updates when no download is running.");
            autoUpdate.CheckedChanged += async delegate
            {
                if (changingPreference) return;
                bool previous = this.settings.AutoUpdate;
                this.settings.AutoUpdate = autoUpdate.Checked;
                if (!SaveSettings())
                {
                    this.settings.AutoUpdate = previous;
                    changingPreference = true;
                    autoUpdate.Checked = previous;
                    changingPreference = false;
                    return;
                }
                if (autoUpdate.Checked) await CheckUpdates(true);
            };
            footer.Controls.Add(autoUpdate, 0, 0);
            sites = MakeButton("Supported sites", false);
            sites.Dock = DockStyle.Fill;
            sites.Margin = new Padding(0, 10, 0, 0);
            sites.TabIndex = 12;
            sites.Click += delegate
            {
                if (sitesWindow == null || sitesWindow.IsDisposed) { sitesWindow = new SitesForm(engine); sitesWindow.Show(this); }
                else sitesWindow.Activate();
            };
            footer.Controls.Add(sites, 1, 1);
            appVersion = new Label { Text = AppVersionText, ForeColor = muted, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true, Margin = new Padding(0, 10, 0, 0) };
            footer.Controls.Add(appVersion, 0, 1);
            appUpdates = MakeButton("Check app updates", false);
            appUpdates.Dock = DockStyle.Fill;
            appUpdates.Margin = new Padding(0, 10, 0, 0);
            appUpdates.TabIndex = 15;
            appUpdates.Enabled = appUpdater != null;
            appUpdates.Click += async delegate { if (appRelease != null && appRelease.UpdateAvailable) await ApplyAppUpdate(false); else await CheckAppUpdates(true); };
            footer.Controls.Add(appUpdates, 1, 2);
            autoUpdateApp = new CheckBox { Text = "Auto-update app", Checked = this.settings.AutoUpdateApp, AutoSize = true, Dock = DockStyle.Left, Margin = new Padding(0, 10, 0, 0), TabIndex = 14 };
            toolTips.SetToolTip(autoUpdateApp, "Checks for new application features at startup and every 6 hours. The app restarts after applying a verified update while idle.");
            autoUpdateApp.CheckedChanged += async delegate
            {
                if (changingPreference) return;
                bool previous = this.settings.AutoUpdateApp;
                this.settings.AutoUpdateApp = autoUpdateApp.Checked;
                if (!SaveSettings())
                {
                    this.settings.AutoUpdateApp = previous;
                    changingPreference = true;
                    autoUpdateApp.Checked = previous;
                    changingPreference = false;
                    return;
                }
                if (autoUpdateApp.Checked) await CheckAppUpdates(true);
            };
            footer.Controls.Add(autoUpdateApp, 0, 2);
            footer.BackColor = Color.Transparent; footer.Padding = Padding.Empty; CardPanel footerCard = new CardPanel { Dock = DockStyle.Fill, Padding = new Padding(22, 12, 22, 12), Margin = Padding.Empty }; footerCard.Controls.Add(footer); shell.Controls.Add(footerCard, 0, 3);
            updateTimer.Interval = 6 * 60 * 60 * 1000;
            updateTimer.Tick += async delegate { await RunUpdateChecks(); };
            preferenceTimer.Interval = 60000;
            preferenceTimer.Tick += delegate { QueueCloudSync(); };
            Shown += async delegate
            {
                FitToWorkingArea();
                if (PreviewMode) return;
                Task.Run(delegate { AppUpdateEngine.CleanupOldUpdateFiles(); });
                link.Focus();
                if (!String.IsNullOrWhiteSpace(this.settings.LoadWarning)) Log(this.settings.LoadWarning);
                SaveSettings();
                if (cloudEnabled) { preferenceTimer.Start(); QueueCloudSync(); }
                updateTimer.Start();
                await RunUpdateChecks();
            };
            FormClosing += OnClosing;
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            ResumeLayout(false);
            PerformLayout();
        }

        private static string AppVersionText { get { return "App " + typeof(MainForm).Assembly.GetName().Version.ToString(3); } }

        private void FitToWorkingArea()
        {
            Rectangle area = Screen.FromControl(this).WorkingArea;
            MinimumSize = new Size(Math.Min(MinimumSize.Width, area.Width), Math.Min(MinimumSize.Height, area.Height));
            Size = new Size(Math.Min(Width, area.Width), Math.Min(Height, area.Height));
            if (!PreviewMode) Location = new Point(Math.Max(area.Left, Math.Min(Left, area.Right - Width)), Math.Max(area.Top, Math.Min(Top, area.Bottom - Height)));
        }

        private bool SaveSettings()
        {
            if (String.IsNullOrWhiteSpace(settingsPath)) return true;
            try { settings.Save(settingsPath); return true; }
            catch (Exception e) { status.Text = "Couldn't save settings"; detail.Text = "See details for more information."; Log(e.Message); return false; }
        }

        private Label LabelAt(string text, int x, int y, int width, int height, float size, bool bold)
        {
            return new Label { Text = text, Location = new Point(x, y), Size = new Size(width, height), ForeColor = bold ? ink : muted, Font = new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular) };
        }

        private Button MakeButton(string text, bool primary)
        {
            return new RoundedButton(primary, accent, accentLight, ink, border) { Text = text, Cursor = Cursors.Hand, Margin = Padding.Empty };
        }

        private void SetBusy(bool value)
        {
            busy = value;
            link.Enabled = fileName.Enabled = paste.Enabled = quality.Enabled = playlist.Enabled = download.Enabled = changeFolder.Enabled = renameSlot.Enabled = folderSlot.Enabled = platformTabs.Enabled = !value;
            cancel.Enabled = value;
            updates.Enabled = !value && !checking && !appChecking;
            appUpdates.Enabled = appUpdater != null && !value && !checking && !appChecking;
            autoUpdateApp.Enabled = !appApplying;
        }

        private void Log(string text)
        {
            if (IsDisposed || String.IsNullOrWhiteSpace(text)) return;
            if (logs.TextLength > 48000) logs.Text = logs.Text.Substring(logs.TextLength - 30000);
            logs.AppendText(DownloaderEngine.SanitizeEngineText(text) + Environment.NewLine);
        }

        private void ShowProblem(string heading, Exception exception)
        {
            status.Text = heading;
            status.ForeColor = Color.FromArgb(159, 44, 44);
            string message = DownloaderEngine.SanitizeEngineText(exception.Message).Replace("\r", " ").Replace("\n", " ");
            detail.Text = message.Length > 150 ? message.Substring(0, 147) + "… Open details below." : message;
            Log(DownloaderEngine.SanitizeEngineText(exception.ToString()));
            detailsOpen = true;
            logs.Visible = true;
            details.Text = "Hide details";
        }

        private IProgress<DownloadProgress> Reporter()
        {
            int serial = operationSerial;
            return new Progress<DownloadProgress>(delegate(DownloadProgress p)
            {
                if (IsDisposed || closing || serial != operationSerial) return;
                if (!String.IsNullOrWhiteSpace(p.Stage)) status.Text = p.Stage;
                if (!String.IsNullOrWhiteSpace(p.Detail)) { detail.Text = p.Detail; Log(p.Detail); }
                if (p.Percent.HasValue) { bar.Value = Math.Max(0, Math.Min(100, p.Percent.Value)); percent.Text = p.Percent.Value.ToString("0") + "%"; }
                if (!String.IsNullOrWhiteSpace(p.OutputPath)) Log("Saved: " + p.OutputPath);
            });
        }

        private async Task Download()
        {
            if (busy || closing) return;
            if (cloudEnabled && !PreviewMode && !LicenseSession.IsVerified())
            {
                status.Text = "Activation required";
                status.ForeColor = Color.FromArgb(159, 44, 44);
                detail.Text = "Restart Clip Downloader to verify your license.";
                return;
            }
            Uri uri;
            string url = link.Text.Trim();
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                status.Text = "Add a video link first";
                status.ForeColor = Color.FromArgb(159, 44, 44);
                detail.Text = "Paste a complete link beginning with https:// or http://.";
                link.Focus();
                return;
            }
            if (!MatchesPlatform(uri, platformIndex))
            {
                status.Text = "Check the video link";
                status.ForeColor = Color.FromArgb(159, 44, 44);
                detail.Text = "Paste a " + platformTabs.SelectedTab.Text + " link, or use the All tab.";
                link.Focus();
                return;
            }
            string chosenName;
            try
            {
                DownloaderEngine.NormalizeFileName(fileName.Text);
                chosenName = String.IsNullOrWhiteSpace(fileName.Text) ? null : fileName.Text.Trim();
            }
            catch (ArgumentException e)
            {
                status.Text = "Check the file name";
                status.ForeColor = Color.FromArgb(159, 44, 44);
                detail.Text = e.Message;
                fileName.Focus();
                fileName.SelectAll();
                return;
            }
            logs.Clear();
            status.ForeColor = ink;
            status.Text = "Getting your video…";
            detail.Text = "Looking up the link and available formats.";
            percent.Text = "";
            bar.Value = 0;
            SetBusy(true);
            operationSerial++;
            operation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            try
            {
                await engine.DownloadAsync(new DownloadRequest { Url = url, Folder = folder, FileName = chosenName, Quality = quality.SelectedIndex == 1 ? "1080p" : quality.SelectedIndex == 2 ? "720p" : "Best", Playlist = playlist.Checked }, Reporter(), operation.Token);
                operation.Token.ThrowIfCancellationRequested();
                fileName.Clear();
                status.Text = "Download complete";
                detail.Text = "Saved to your download folder. Select Open folder to find your video.";
                bar.Value = 100;
                percent.Text = "100%";
            }
            catch (OperationCanceledException) { if (!closing && !IsDisposed) { status.Text = "Download cancelled"; detail.Text = "You can start the same link again to resume supported downloads."; } }
            catch (Exception e) { if (!closing && !IsDisposed) ShowProblem("Couldn't download this link", e); }
            finally { operationSerial++; operation.Dispose(); operation = null; if (!closing && !IsDisposed) SetBusy(false); else busy = false; }
            await DrainAppUpdates();
            if (closing || IsDisposed) return;
            if (pendingAutoCheck) await CheckUpdates(true);
            else await TryAutomaticUpdate();
        }

        private static bool MatchesPlatform(Uri uri, int platform)
        {
            if (platform == 0) return true;
            string host = uri.DnsSafeHost.TrimEnd('.').ToLowerInvariant();
            string[] allowed = platform == 1 ? new string[] { "instagram.com", "instagr.am" } :
                platform == 2 ? new string[] { "youtube.com", "youtu.be", "youtube-nocookie.com" } :
                platform == 3 ? new string[] { "tiktok.com", "tiktokv.com" } : new string[0];
            foreach (string domain in allowed) if (host == domain || host.EndsWith("." + domain, StringComparison.Ordinal)) return true;
            return false;
        }

        private async Task CheckUpdates(bool allowAutomaticUpdate)
        {
            if (allowAutomaticUpdate) pendingAutoCheck = true;
            if (checking || busy || appChecking || closing || IsDisposed) return;
            bool automatic = pendingAutoCheck;
            pendingAutoCheck = false;
            checking = true;
            updates.Enabled = false;
            updates.Text = "Checking…";
            try
            {
                updateInfo = await engine.CheckUpdatesAsync(lifetime.Token);
                lifetime.Token.ThrowIfCancellationRequested();
                if (allowAutomaticUpdate && updateInfo.UpdateAvailable && !busy && !closing && !IsDisposed) { status.Text = "Downloader update available"; detail.Text = "Select Update downloader to install."; }
            }
            catch (OperationCanceledException) { }
            catch (Exception e) { updateInfo = null; if (!closing && !IsDisposed) { if (allowAutomaticUpdate && !busy) { status.Text = "Update check unavailable"; detail.Text = "Try again or see details."; } Log(e.Message); } }
            finally { checking = false; if (!closing && !IsDisposed) { updates.Enabled = !busy; updates.Text = updateInfo != null && updateInfo.UpdateAvailable ? "Update downloader" : "Check for updates"; } }
            await DrainAppUpdates();
            if (closing || IsDisposed) return;
            automatic = automatic || pendingAutoCheck;
            pendingAutoCheck = false;
            if (automatic) await TryAutomaticUpdate();
        }

        private async Task TryAutomaticUpdate()
        {
            if (busy || checking || appChecking || closing || IsDisposed || !autoUpdate.Checked || updateInfo == null || !updateInfo.UpdateAvailable) return;
            DateTime now = DateTime.UtcNow;
            if (!settings.CanAutoAttempt(updateInfo.LatestVersion, now)) return;
            settings.RecordAutoAttempt(updateInfo.LatestVersion, now);
            if (!SaveSettings()) return;
            await UpdateDownloader();
        }

        private async Task UpdateDownloader()
        {
            if (busy || closing || checking || appChecking) return;
            SetBusy(true);
            status.ForeColor = ink;
            status.Text = "Updating downloader…";
            detail.Text = "Keeping the downloader ready for changes on video sites.";
            bar.Value = 0;
            percent.Text = "";
            operationSerial++;
            operation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            try
            {
                string previousVersion = updateInfo != null ? updateInfo.InstalledVersion : await engine.GetVersionAsync(operation.Token);
                await engine.UpdateAsync(Reporter(), operation.Token);
                string installedVersion = await engine.GetVersionAsync(operation.Token);
                operation.Token.ThrowIfCancellationRequested();
                updateInfo = null;
                bool changed = !String.Equals(previousVersion, installedVersion, StringComparison.OrdinalIgnoreCase);
                status.Text = changed ? "Downloader updated" : "No update installed";
                detail.Text = changed ? "Your downloader is ready. Paste a link above." : "Your installer may not have the newest release yet. Try again later.";
            }
            catch (OperationCanceledException) { if (!closing && !IsDisposed) { status.Text = "Update cancelled"; detail.Text = "Check for updates again when you're ready."; } }
            catch (Exception e) { if (!closing && !IsDisposed) ShowProblem("Couldn't update downloader", e); }
            finally { operationSerial++; operation.Dispose(); operation = null; if (!closing && !IsDisposed) SetBusy(false); else busy = false; }
            await DrainAppUpdates();
            if (closing || IsDisposed) return;
            if (sitesWindow != null && !sitesWindow.IsDisposed && !closing) await sitesWindow.ReloadAsync();
            await CheckUpdates(false);
        }

        private async Task RunUpdateChecks()
        {
            await CheckAppUpdates(true);
            if (!closing && !IsDisposed) await CheckUpdates(true);
        }

        private async Task CheckAppUpdates(bool allowAutomaticUpdate)
        {
            if (appUpdater == null || closing || IsDisposed) return;
            if (allowAutomaticUpdate) pendingAppAutomatic = true;
            if (busy || checking || appChecking) { pendingAppCheck = true; return; }
            bool automatic = pendingAppAutomatic;
            pendingAppAutomatic = false;
            pendingAppCheck = false;
            appChecking = true;
            appUpdates.Enabled = updates.Enabled = false;
            appUpdates.Text = "Checking app…";
            appVersion.Text = AppVersionText + " · Checking…";
            try
            {
                AppRelease release = await appUpdater.CheckAsync(lifetime.Token);
                lifetime.Token.ThrowIfCancellationRequested();
                appRelease = release;
                appVersion.Text = AppVersionText + (release != null && release.UpdateAvailable ? " · Update " + release.Version + " available" : " · Up to date");
            }
            catch (OperationCanceledException) { }
            catch (Exception e)
            {
                appRelease = null;
                if (!closing && !IsDisposed) { appVersion.Text = AppVersionText + " · Check unavailable"; Log(e.Message); }
            }
            finally
            {
                appChecking = false;
                if (!closing && !IsDisposed)
                {
                    appUpdates.Enabled = !busy && !checking;
                    updates.Enabled = !busy && !checking;
                    appUpdates.Text = appRelease != null && appRelease.UpdateAvailable ? "Install app update" : "Check app updates";
                }
            }
            automatic = automatic || pendingAppAutomatic;
            pendingAppAutomatic = false;
            pendingAppCheck = false;
            if (automatic) await TryAutomaticAppUpdate();
            if (!closing && !IsDisposed && pendingAutoCheck && !busy && !checking) await CheckUpdates(true);
        }

        private async Task DrainAppUpdates()
        {
            if (appUpdater == null || closing || IsDisposed || busy || checking || appChecking) return;
            if (pendingAppCheck) await CheckAppUpdates(true);
            else await TryAutomaticAppUpdate();
        }

        private async Task TryAutomaticAppUpdate()
        {
            if (appUpdater == null || busy || checking || appChecking || closing || IsDisposed || !autoUpdateApp.Checked || appRelease == null || !appRelease.UpdateAvailable) return;
            if (!settings.CanAutoAppAttempt(appRelease.Version, DateTime.UtcNow)) return;
            await ApplyAppUpdate(true);
        }

        private async Task ApplyAppUpdate(bool automatic)
        {
            if (appUpdater == null || appRelease == null || !appRelease.UpdateAvailable || busy || checking || appChecking || closing || IsDisposed) return;
            settings.RecordAutoAppAttempt(appRelease.Version, DateTime.UtcNow);
            if (!SaveSettings()) return;
            appApplying = true;
            SetBusy(true);
            status.ForeColor = ink;
            status.Text = "Updating Clip Downloader…";
            detail.Text = "Downloading and verifying the new application. It will restart when ready.";
            bar.Value = 0;
            percent.Text = "";
            operationSerial++;
            operation = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            try
            {
                string stage = await appUpdater.StageAsync(appRelease, Reporter(), operation.Token);
                operation.Token.ThrowIfCancellationRequested();
                appUpdater.LaunchApply(stage);
                status.Text = "Restarting to finish the update…";
                detail.Text = "Your settings and downloaded videos will be kept.";
                closing = true;
                allowClose = true;
                updateTimer.Stop();
                lifetime.Cancel();
                Close();
            }
            catch (OperationCanceledException) { if (!closing && !IsDisposed) { status.Text = "Application update cancelled"; detail.Text = "Your current version is still ready to use."; } }
            catch (Exception e) { if (!closing && !IsDisposed) ShowProblem("Couldn't update the application", e); }
            finally
            {
                operationSerial++;
                operation.Dispose();
                operation = null;
                appApplying = false;
                if (!closing && !IsDisposed) SetBusy(false); else busy = false;
            }
        }

        private void OpenFolder()
        {
            try { Directory.CreateDirectory(folder); Process.Start(new ProcessStartInfo { FileName = folder, UseShellExecute = true }); }
            catch (Exception e) { ShowProblem("Couldn't open the download folder", e); }
        }

        private void ChooseFolder()
        {
            if (busy || closing) return;
            using (FolderBrowserDialog chooser = new FolderBrowserDialog { Description = "Choose where downloaded videos are saved", SelectedPath = folder, ShowNewFolderButton = true })
                if (chooser.ShowDialog(this) == DialogResult.OK) SetDownloadFolder(chooser.SelectedPath);
        }

        private async void QueueCloudSync()
        {
            if (!cloudEnabled || closing || IsDisposed) return;
            if (cloudChecking) { cloudPending = true; return; }
            cloudChecking = true;
            try
            {
                int conflictCount = 0;
                do
                {
                    cloudPending = false;
                    string key = new LicenseVault().Load();
                    if (String.IsNullOrWhiteSpace(key)) throw new InvalidOperationException("No license is available for preference sync.");
                    string device = LicenseDevice.Current();
                    CloudPreferencesClient client = new CloudPreferencesClient();
                    CloudPreferences remote = await client.ReadAsync(key, device, lifetime.Token);
                    if (closing || IsDisposed) return;
                    int dirty = settings.CloudDirtyMask;
                    int localQuality = settings.QualityIndex;
                    string[] localNames = (string[])settings.FolderSlotNames.Clone();
                    if (remote.Revision == 0) { remote.Quality = localQuality; remote.Names = (string[])localNames.Clone(); dirty = 63; }
                    else {
                        if ((dirty & 1) != 0) remote.Quality = localQuality;
                        for (int i=0;i<5;i++) if ((dirty & (1 << (i+1))) != 0) remote.Names[i] = localNames[i];
                    }
                    if (dirty != 0) {
                        try { await client.WriteAsync(key, device, remote, lifetime.Token); }
                        catch (PreferenceConflictException) { if (++conflictCount >= 3) throw new InvalidOperationException("Preferences are being changed on another device."); cloudPending = true; continue; }
                        if (closing || IsDisposed) return;
                    }
                    int currentDirty = settings.CloudDirtyMask;
                    if ((dirty & 1) != 0 && settings.QualityIndex == localQuality) currentDirty &= ~1;
                    for (int i=0;i<5;i++) if ((dirty & (1 << (i+1))) != 0 && settings.FolderSlotNames[i] == localNames[i]) currentDirty &= ~(1 << (i+1));
                    cloudApplying = true;
                    try {
                        if ((currentDirty & 1) == 0) { settings.QualityIndex = remote.Quality; quality.SelectedIndex = remote.Quality; }
                        changingFolderSlot = true;
                        try { for (int i=0;i<5;i++) if ((currentDirty & (1 << (i+1))) == 0) { settings.FolderSlotNames[i] = remote.Names[i]; folderSlot.Items[i] = remote.Names[i]; } folderSlot.SelectedIndex = settings.SelectedFolderSlot; }
                        finally { changingFolderSlot = false; }
                        settings.CloudDirtyMask = currentDirty;
                        if (!SaveSettings()) { settings.CloudDirtyMask |= dirty; return; }
                    } finally { cloudApplying = false; }
                } while (cloudPending && !closing && !IsDisposed);
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { if (!closing && !IsDisposed) { Log("Preference sync: " + ex.Message); if (!busy) { status.Text = "Preferences could not sync"; detail.Text = "Your local settings are kept. Sync will retry."; } } }
            finally { cloudChecking = false; }
        }

        private void PromptRenameSlot()
        {
            if (busy || closing) return;
            using (Form dialog = new Form { Text = "Rename folder slot", StartPosition = FormStartPosition.CenterParent, ClientSize = new Size(400, 150), FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ShowInTaskbar = false, Font = Font })
            {
                Label label = new Label { Text = "Name for this folder slot", Left = 18, Top = 16, AutoSize = true };
                TextBox name = new TextBox { Left = 18, Top = 42, Width = 364, MaxLength = 40, Text = settings.FolderSlotNames[settings.SelectedFolderSlot], AccessibleName = "Folder slot name" };
                Button save = new Button { Text = "Save", Left = 214, Top = 93, Width = 80, DialogResult = DialogResult.None };
                Button cancelName = new Button { Text = "Cancel", Left = 302, Top = 93, Width = 80, DialogResult = DialogResult.Cancel };
                save.Click += delegate {
                    if (!AppSettings.IsValidSlotName(name.Text)) { MessageBox.Show(dialog, "Enter a name of up to 40 characters.", "Rename folder slot", MessageBoxButtons.OK, MessageBoxIcon.Information); name.Focus(); return; }
                    if (SetFolderSlotName(name.Text)) dialog.DialogResult = DialogResult.OK;
                    else MessageBox.Show(dialog, "The name could not be saved. Check your settings folder and try again.", "Rename folder slot", MessageBoxButtons.OK, MessageBoxIcon.Error);
                };
                dialog.Controls.AddRange(new Control[] { label, name, save, cancelName });
                dialog.AcceptButton = save; dialog.CancelButton = cancelName;
                dialog.Shown += delegate { name.SelectAll(); name.Focus(); };
                dialog.ShowDialog(this);
            }
        }

        private bool SetFolderSlotName(string name)
        {
            if (busy || closing || !AppSettings.IsValidSlotName(name)) return false;
            int selected = settings.SelectedFolderSlot;
            string previous = settings.FolderSlotNames[selected];
            int previousDirty = settings.CloudDirtyMask;
            settings.FolderSlotNames[selected] = name.Trim();
            settings.CloudDirtyMask |= 1 << (selected + 1);
            if (!SaveSettings()) { settings.FolderSlotNames[selected] = previous; settings.CloudDirtyMask = previousDirty; return false; }
            changingFolderSlot = true;
            try { folderSlot.Items[selected] = settings.FolderSlotNames[selected]; folderSlot.SelectedIndex = selected; toolTips.SetToolTip(folderSlot, settings.FolderSlotNames[selected] + " — choose a saved folder, or use Rename to change its name."); }
            finally { changingFolderSlot = false; }
            QueueCloudSync();
            return true;
        }

        private void ChangeFolderSlot()
        {
            if (changingFolderSlot || busy || closing) return;
            int previousSlot = settings.SelectedFolderSlot;
            string previousFolder = settings.DownloadFolder;
            int selectedSlot = folderSlot.SelectedIndex;
            if (selectedSlot < 0 || selectedSlot >= 5 || selectedSlot == previousSlot) return;
            settings.FolderSlots[previousSlot] = previousFolder;
            settings.SelectedFolderSlot = selectedSlot;
            settings.DownloadFolder = settings.FolderSlots[selectedSlot];
            if (!SaveSettings())
            {
                settings.SelectedFolderSlot = previousSlot;
                settings.DownloadFolder = previousFolder;
                changingFolderSlot = true;
                try { folderSlot.SelectedIndex = previousSlot; } finally { changingFolderSlot = false; }
                return;
            }
            RefreshFolderDestination();
            toolTips.SetToolTip(folderSlot, settings.FolderSlotNames[selectedSlot] + " — choose a saved folder, or use Rename to change its name.");
        }

        private void RefreshFolderDestination()
        {
            folder = String.IsNullOrWhiteSpace(settings.DownloadFolder) ? AppPaths.DefaultDownloadFolder : settings.DownloadFolder;
            destination.Text = "Save to  " + folder;
            destination.AccessibleName = "Download folder: " + folder;
            toolTips.SetToolTip(destination, folder);
        }

        private bool SetDownloadFolder(string selected)
        {
            if (busy || closing) return false;
            string previous = settings.DownloadFolder;
            try
            {
                string chosen = AppSettings.NormalizeDownloadFolder(selected);
                if (chosen == null) return false;
                settings.DownloadFolder = chosen;
                if (!SaveSettings()) { settings.DownloadFolder = previous; return false; }
                settings.FolderSlots[settings.SelectedFolderSlot] = chosen;
                RefreshFolderDestination();
                return true;
            }
            catch (Exception e) { settings.DownloadFolder = previous; ShowProblem("Couldn't change the download folder", e); return false; }
        }

        private async void OnClosing(object sender, FormClosingEventArgs e)
        {
            if (allowClose) return;
            if (closing) { e.Cancel = true; return; }
            if (busy)
            {
                if (MessageBox.Show(this, "Cancel the current task and close Clip Downloader?", "Task in progress", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) { e.Cancel = true; return; }
                e.Cancel = true;
                closing = true;
                updateTimer.Stop();
                lifetime.Cancel();
                if (operation != null) operation.Cancel();
                while (busy) await Task.Delay(100);
                allowClose = true;
                Close();
                return;
            }
            closing = true;
            updateTimer.Stop();
            lifetime.Cancel();
            allowClose = true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { closing = true; lifetime.Cancel(); updateTimer.Dispose(); preferenceTimer.Dispose(); toolTips.Dispose(); }
            base.Dispose(disposing);
            if (disposing && ownedIcon != null) { ownedIcon.Dispose(); ownedIcon = null; }
        }
    }
    internal static class UiDraw { public static GraphicsPath RoundedRect(RectangleF r, float radius) { GraphicsPath p = new GraphicsPath(); float d = Math.Min(radius * 2F, Math.Min(r.Width, r.Height)); if (d <= 0F) { p.AddRectangle(r); return p; } p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p; } } internal sealed class CardPanel : Panel { public CardPanel() { DoubleBuffered = true; BackColor = Color.Transparent; ResizeRedraw = true; } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; RectangleF r = new RectangleF(0.5F, 0.5F, Width - 2F, Height - 2F); using (GraphicsPath p = UiDraw.RoundedRect(r, 12F)) using (SolidBrush b = new SolidBrush(Color.White)) using (Pen pen = new Pen(Color.FromArgb(228, 232, 240), 1F)) { e.Graphics.FillPath(b, p); e.Graphics.DrawPath(pen, p); } } } internal sealed class InputFrame : Panel { private readonly Control inner; private readonly Color borderColor; private readonly Color focusColor; private bool focused; public InputFrame(Control inner, Color borderColor, Color focusColor) { this.inner = inner; this.borderColor = borderColor; this.focusColor = focusColor; DoubleBuffered = true; BackColor = Color.White; ResizeRedraw = true; inner.Anchor = AnchorStyles.Left | AnchorStyles.Right; inner.Enter += delegate { focused = true; Invalidate(); }; inner.Leave += delegate { focused = false; Invalidate(); }; Click += delegate { inner.Focus(); }; Controls.Add(inner); Layout += delegate { PositionInner(); }; Resize += delegate { PositionInner(); }; } private void PositionInner() { if (inner == null) return; int padX = 12; inner.Width = Math.Max(10, Width - padX * 2); inner.Location = new Point(padX, Math.Max(4, (Height - inner.Height) / 2)); } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; RectangleF r = new RectangleF(1F, 1F, Width - 2.5F, Height - 2.5F); using (GraphicsPath p = UiDraw.RoundedRect(r, 8F)) using (SolidBrush b = new SolidBrush(Color.White)) using (Pen pen = new Pen(focused ? focusColor : borderColor, focused ? 1.8F : 1F)) { e.Graphics.FillPath(b, p); e.Graphics.DrawPath(pen, p); } } } internal sealed class RoundedButton : Button { private readonly bool primary; private readonly Color accent; private readonly Color accentLight; private readonly Color ink; private readonly Color border; private bool hovered; private bool pressed; public RoundedButton(bool primary, Color accent, Color accentLight, Color ink, Color border) { this.primary = primary; this.accent = accent; this.accentLight = accentLight; this.ink = ink; this.border = border; SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0; MouseEnter += delegate { hovered = true; Invalidate(); }; MouseLeave += delegate { hovered = false; pressed = false; Invalidate(); }; MouseDown += delegate { pressed = true; Invalidate(); }; MouseUp += delegate { pressed = false; Invalidate(); }; } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; e.Graphics.Clear(Color.White); RectangleF r = new RectangleF(0.5F, 0.5F, Width - 2F, Height - 2F); Color fill = primary ? (Enabled ? (pressed ? ControlPaint.Dark(accent, 0.08F) : (hovered ? accentLight : accent)) : Color.FromArgb(200, 204, 214)) : (Enabled ? (pressed ? Color.FromArgb(232, 236, 244) : (hovered ? Color.FromArgb(245, 247, 252) : Color.White)) : Color.FromArgb(246, 247, 250)); using (GraphicsPath p = UiDraw.RoundedRect(r, 8F)) using (SolidBrush b = new SolidBrush(fill)) { e.Graphics.FillPath(b, p); if (!primary) { using (Pen pen = new Pen(border, 1F)) e.Graphics.DrawPath(pen, p); } } TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, primary ? Color.White : (Enabled ? ink : Color.FromArgb(150, 156, 168)), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding); } }
        internal sealed class VersionBadge : Control { public Color Accent; public VersionBadge() { DoubleBuffered = true; ResizeRedraw = true; } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; RectangleF r = new RectangleF(0.5F, 0.5F, Width - 2F, Height - 2F); using (GraphicsPath p = UiDraw.RoundedRect(r, r.Height / 2F)) using (SolidBrush b = new SolidBrush(Color.FromArgb(239, 235, 251))) using (Pen pen = new Pen(Color.FromArgb(215, 205, 245), 1F)) { e.Graphics.FillPath(b, p); e.Graphics.DrawPath(pen, p); } using (Font f = new Font("Segoe UI", 8.5F, FontStyle.Bold)) { TextRenderer.DrawText(e.Graphics, Text, f, ClientRectangle, Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter); } } } internal sealed class ProgressView : Control { private double value; public Color Accent; public double Value { get { return value; } set { this.value = Math.Max(0D, Math.Min(100D, value)); Invalidate(); } } public ProgressView() { DoubleBuffered = true; ResizeRedraw = true; AccessibleName = "Download progress"; } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; float r = (Height - 1F) / 2F; RectangleF tr = new RectangleF(0F, 0F, Width - 1F, Height - 1F); using (GraphicsPath track = UiDraw.RoundedRect(tr, r)) using (SolidBrush tb = new SolidBrush(Color.FromArgb(226, 229, 238))) { e.Graphics.FillPath(tb, track); } float fw = (float)(Width * value / 100D); if (fw > 2F) { RectangleF fr = new RectangleF(0F, 0F, Math.Min(Width - 1F, fw), Height - 1F); using (GraphicsPath fill = UiDraw.RoundedRect(fr, Math.Min(r, fr.Width / 2F))) using (LinearGradientBrush gb = new LinearGradientBrush(fr, Accent, ControlPaint.Light(Accent, 0.25F), LinearGradientMode.Horizontal)) { e.Graphics.FillPath(gb, fill); } } } } internal sealed class LogoView : Control { public Color Accent; public LogoView() { DoubleBuffered = true; ResizeRedraw = true; } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; RectangleF r = new RectangleF(0.5F, 0.5F, Width - 1.5F, Height - 1.5F); using (GraphicsPath sq = UiDraw.RoundedRect(r, 12F)) using (LinearGradientBrush gb = new LinearGradientBrush(r, Accent, ControlPaint.Dark(Accent, 0.15F), LinearGradientMode.ForwardDiagonal)) { e.Graphics.FillPath(gb, sq); } using (Pen pen = new Pen(Color.White, 2.4F)) { pen.StartCap = pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round; e.Graphics.DrawLine(pen, Width / 2F, 9F, Width / 2F, 26F); e.Graphics.DrawLines(pen, new PointF[] { new PointF(14F, 20F), new PointF(Width / 2F, 27F), new PointF(Width - 14F, 20F) }); e.Graphics.DrawLines(pen, new PointF[] { new PointF(11F, 29F), new PointF(11F, 33F), new PointF(Width - 11F, 33F), new PointF(Width - 11F, 29F) }); } } }
    internal sealed class CleanTabControl : TabControl { private readonly Color accent; private readonly Color ink; private readonly Color muted; private readonly Color[] dots; public CleanTabControl(Color accent, Color ink, Color muted) { this.accent = accent; this.ink = ink; this.muted = muted; this.dots = new Color[] { accent, Color.FromArgb(225, 48, 108), Color.FromArgb(230, 33, 23), ink }; SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); } protected override void OnPaint(PaintEventArgs e) { if (Width <= 2 || Height <= 2) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; e.Graphics.Clear(Color.White); using (Pen line = new Pen(Color.FromArgb(230, 234, 242), 1F)) e.Graphics.DrawLine(line, 0, Height - 1, Width, Height - 1); for (int i = 0; i < TabCount; i++) { Rectangle rect = GetTabRect(i); if (rect.Width <= 4 || rect.Height <= 4) continue; bool selected = (i == SelectedIndex); RectangleF pill = new RectangleF(rect.X + 2F, rect.Y + 2F, rect.Width - 6F, rect.Height - 4F); if (selected) { using (GraphicsPath p = UiDraw.RoundedRect(pill, 8F)) using (SolidBrush bg = new SolidBrush(Color.FromArgb(239, 235, 251))) e.Graphics.FillPath(bg, p); using (SolidBrush barBrush = new SolidBrush(accent)) e.Graphics.FillRectangle(barBrush, pill.X + 10F, Height - 3F, Math.Max(8F, pill.Width - 20F), 2.5F); } Color dotColor = i < dots.Length ? dots[i] : accent; using (SolidBrush db = new SolidBrush(dotColor)) e.Graphics.FillEllipse(db, pill.X + 12F, pill.Y + (pill.Height - 7F) / 2F, 7F, 7F); Rectangle textRect = new Rectangle((int)pill.X + 24, (int)pill.Y, Math.Max(10, (int)pill.Width - 28), (int)pill.Height); using (Font f = new Font(Font, selected ? FontStyle.Bold : FontStyle.Regular)) TextRenderer.DrawText(e.Graphics, TabPages[i].Text, f, textRect, selected ? accent : muted, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis); } } } }
    
