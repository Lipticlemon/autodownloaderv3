using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ClipDownloader
{
    public sealed class SitesForm : Form
    {
        private readonly IDownloaderEngine engine;
        private readonly CancellationTokenSource lifetime = new CancellationTokenSource();
        private readonly TextBox search;
        private readonly ListBox list;
        private readonly Label count;
        private readonly Button reload;
        private readonly Label notes;
        private readonly ToolTip errorTip = new ToolTip();
        private const string SiteNotes = "Sites can change or require sign-in, regional access, or a subscription. Entries marked broken may fail. Direct video links and embedded videos may also work.";
        private string[] allSites = new string[0];
        private bool loading, closing;
        private Icon ownedIcon;
        public bool PreviewMode;

        public SitesForm(IDownloaderEngine engine)
        {
            this.engine = engine;
            SuspendLayout();
            Text = "Supported sites — Clip Downloader";
            Font = new Font("Segoe UI", 10F);
            BackColor = Color.FromArgb(243, 245, 250); ForeColor = Color.FromArgb(24, 30, 46);
            ClientSize = new Size(690, 570);
            MinimumSize = new Size(580, 510);
            StartPosition = FormStartPosition.CenterParent;
            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
            if (File.Exists(iconPath)) { ownedIcon = new Icon(iconPath); Icon = ownedIcon; }

            TableLayoutPanel shell = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24), ColumnCount = 1, RowCount = 7 };
            foreach (float height in new float[] { 38, 48, 25, 41, 34 }) shell.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
            shell.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            shell.RowStyles.Add(new RowStyle(SizeType.Absolute, 66));
            Controls.Add(shell);
            shell.Controls.Add(new Label { Text = "Supported sites", Font = new Font("Segoe UI", 18F, FontStyle.Bold), Dock = DockStyle.Fill, Margin = Padding.Empty }, 0, 0);
            shell.Controls.Add(new Label { Text = "The full list supported by the download engine. Entries can cover videos, channels, playlists, or search.", Dock = DockStyle.Fill, ForeColor = Color.FromArgb(92, 100, 115), Margin = Padding.Empty }, 0, 1);
            shell.Controls.Add(new Label { Text = "Search sites", AutoSize = true, Margin = Padding.Empty }, 0, 2);
            TableLayoutPanel searchRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Margin = Padding.Empty };
            searchRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            searchRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 110));
            search = new TextBox { Dock = DockStyle.Fill, Margin = new Padding(0, 3, 10, 5), AccessibleName = "Search supported sites", TabIndex = 0, Font = new Font("Segoe UI", 11F) };
            search.TextChanged += delegate { ApplyFilter(); };
            reload = new Button { Text = "Reload list", Dock = DockStyle.Fill, Margin = new Padding(0, 0, 0, 5), TabIndex = 1, FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Color.FromArgb(24, 30, 46), Cursor = Cursors.Hand, UseVisualStyleBackColor = false };
            reload.FlatAppearance.BorderSize = 1;
            reload.FlatAppearance.BorderColor = Color.FromArgb(214, 220, 232);
            reload.FlatAppearance.MouseOverBackColor = Color.FromArgb(245, 247, 252);
            reload.Click += async delegate { await ReloadAsync(); };
            searchRow.Controls.Add(search, 0, 0);
            searchRow.Controls.Add(reload, 1, 0);
            shell.Controls.Add(searchRow, 0, 3);
            count = new Label { Text = "Loading sites…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, ForeColor = Color.FromArgb(92, 100, 115), Margin = Padding.Empty };
            shell.Controls.Add(count, 0, 4);
            list = new ListBox { Dock = DockStyle.Fill, HorizontalScrollbar = true, IntegralHeight = false, BorderStyle = BorderStyle.FixedSingle, AccessibleName = "Supported sites list", TabIndex = 2, Margin = new Padding(0, 0, 0, 8), BackColor = Color.White, Font = new Font("Segoe UI", 10F) };
            shell.Controls.Add(list, 0, 5);
            notes = new Label { Text = SiteNotes, Dock = DockStyle.Fill, ForeColor = Color.FromArgb(92, 100, 115), Margin = new Padding(0, 8, 0, 0), AutoEllipsis = true };
            shell.Controls.Add(notes, 0, 6);
            Shown += async delegate { search.Focus(); if (!PreviewMode) await ReloadAsync(); };
            FormClosing += delegate { closing = true; lifetime.Cancel(); };
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            ResumeLayout(false);
            PerformLayout();
        }

        public async Task ReloadAsync()
        {
            if (loading || closing || IsDisposed) return;
            loading = true;
            reload.Enabled = false;
            search.Enabled = list.Enabled = false;
            count.Text = "Loading sites...";
            notes.Text = SiteNotes;
            errorTip.SetToolTip(notes, null);
            try
            {
                string[] sites = await engine.ListSupportedSitesAsync(lifetime.Token);
                lifetime.Token.ThrowIfCancellationRequested();
                allSites = sites;
                ApplyFilter();
            }
            catch (OperationCanceledException) { }
            catch (Exception e)
            {
                if (!closing && !IsDisposed)
                {
                    allSites = new string[0];
                    list.Items.Clear();
                    count.Text = "Couldn't load sites. Select Reload list to retry.";
                    notes.Text = e.Message;
                    errorTip.SetToolTip(notes, e.Message);
                }
            }
            finally { loading = false; if (!closing && !IsDisposed) search.Enabled = list.Enabled = reload.Enabled = true; }
        }

        private void ApplyFilter()
        {
            if (closing || IsDisposed) return;
            string query = search.Text.Trim();
            string[] matches = allSites.Where(x => x.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0).ToArray();
            list.BeginUpdate();
            try { list.Items.Clear(); list.Items.AddRange(matches); }
            finally { list.EndUpdate(); }
            count.Text = matches.Length == 0 && query.Length > 0 ? "No matches. Try another site name." : matches.Length.ToString("N0") + " of " + allSites.Length.ToString("N0") + " entries";
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { closing = true; lifetime.Cancel(); errorTip.Dispose(); }
            base.Dispose(disposing);
            if (disposing && ownedIcon != null) { ownedIcon.Dispose(); ownedIcon = null; }
        }
    }
}
