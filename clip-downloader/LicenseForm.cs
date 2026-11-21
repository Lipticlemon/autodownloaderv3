using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ClipDownloader
{
    public static class LicenseGate
    {
        // Call before creating MainForm. Every launch must receive an active online response.
        public static bool Show()
        {
            using (LicenseForm form = new LicenseForm(new LicenseClient(), new LicenseVault()))
                return form.ShowDialog() == DialogResult.OK;
        }
    }
    internal static class LicenseSession
    {
       private static readonly byte[] runtimeSalt = Guid.NewGuid().ToByteArray();
private static string sessionProof;

internal static void MarkVerified(string key, string deviceId)
{
if (String.IsNullOrWhiteSpace(key) || String.IsNullOrWhiteSpace(deviceId)) return;
sessionProof = ComputeProof(key.Trim(), deviceId.Trim());
}
       internal static bool IsVerified()
        {
            return !String.IsNullOrEmpty(sessionProof) && sessionProof.Length == 64;
        }

        private static string ComputeProof(string key, string deviceId)
        {
            byte[] data = Encoding.UTF8.GetBytes(key + "|" + deviceId);
            byte[] combined = new byte[runtimeSalt.Length + data.Length];
            Buffer.BlockCopy(runtimeSalt, 0, combined, 0, runtimeSalt.Length);
            Buffer.BlockCopy(data, 0, combined, runtimeSalt.Length, data.Length);
            using (SHA256 sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(combined)).Replace("-", "").ToLowerInvariant();
        }
    }
    
    public sealed class LicenseForm : Form
    {
        private readonly LicenseClient client;
        private readonly LicenseVault vault;
        private readonly TextBox keyBox;
        private readonly TextBox status;
        private readonly Button verify;
        private readonly CancellationTokenSource cancellation = new CancellationTokenSource();
        private bool validating;
        private Icon appIcon;

        public LicenseForm(LicenseClient client, LicenseVault vault)
        {
            this.client = client; this.vault = vault;
            Text = "Activate Clip Downloader"; StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 10F); BackColor = Color.FromArgb(243, 245, 250); ForeColor = Color.FromArgb(24, 30, 46); ClientSize = new Size(490, 290); MinimumSize = new Size(440, 310); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; DoubleBuffered = true; string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico"); if (File.Exists(iconPath)) { try { appIcon = new Icon(iconPath); Icon = appIcon; } catch { } } Label title = new Label { Text = "Enter your license key", BackColor = Color.White, ForeColor = Color.FromArgb(24, 30, 46), Left = 32, Top = 30, Width = 426, Height = 30, Font = new Font("Segoe UI", 14F, FontStyle.Bold) }; Label instructions = new Label { Text = "An internet connection is required each time the app opens.", BackColor = Color.White, ForeColor = Color.FromArgb(93, 102, 122), Left = 32, Top = 64, Width = 426, Height = 24 }; keyBox = new TextBox { Left = 32, Top = 98, Width = 426, Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right, Font = new Font("Segoe UI", 11F), BorderStyle = BorderStyle.FixedSingle, UseSystemPasswordChar = true, AccessibleName = "License key" }; status = new TextBox { Left = 32, Top = 136, Width = 426, Height = 82, Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right, BackColor = Color.FromArgb(248, 249, 252), BorderStyle = BorderStyle.FixedSingle, Font = new Font("Segoe UI", 9.5F), ForeColor = Color.FromArgb(159, 44, 44), Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, TabStop = true, AccessibleName = "License status" };
            verify = new Button { Text = "Activate", Left = 334, Top = 230, Width = 124, Height = 36, Anchor = AnchorStyles.Bottom | AnchorStyles.Right, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(89, 65, 193), ForeColor = Color.White, Cursor = Cursors.Hand, Font = new Font("Segoe UI", 10F, FontStyle.Bold), UseVisualStyleBackColor = false }; verify.FlatAppearance.BorderSize = 0; verify.FlatAppearance.MouseOverBackColor = Color.FromArgb(117, 87, 232);
            Controls.AddRange(new Control[] { title, instructions, keyBox, status, verify });
            AcceptButton = verify;
            verify.Click += async delegate { await ValidateKey(); };
            Shown += async delegate {
                try { keyBox.Text = vault.Load() ?? ""; }
                catch (Exception) { status.Text = "The saved license could not be read. Enter your license key again."; }
                if (!String.IsNullOrEmpty(keyBox.Text)) await ValidateKey();
            };
            FormClosing += delegate { cancellation.Cancel(); };
            FormClosed += delegate { cancellation.Dispose(); if (appIcon != null) { Icon = null; appIcon.Dispose(); appIcon = null; } };
        }

        protected override void OnPaint(PaintEventArgs e) { base.OnPaint(e); if (ClientSize.Width <= 40 || ClientSize.Height <= 40) return; e.Graphics.SmoothingMode = SmoothingMode.AntiAlias; RectangleF card = new RectangleF(14F, 14F, ClientSize.Width - 29F, ClientSize.Height - 29F); using (GraphicsPath path = CreateRoundedRect(card, 12F)) using (SolidBrush fill = new SolidBrush(Color.White)) using (Pen border = new Pen(Color.FromArgb(225, 230, 240), 1F)) { e.Graphics.FillPath(fill, path); e.Graphics.DrawPath(border, path); } }
        private static GraphicsPath CreateRoundedRect(RectangleF bounds, float radius) { float d = radius * 2F; GraphicsPath path = new GraphicsPath(); path.AddArc(bounds.X, bounds.Y, d, d, 180F, 90F); path.AddArc(bounds.Right - d, bounds.Y, d, d, 270F, 90F); path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0F, 90F); path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90F, 90F); path.CloseFigure(); return path; }

        private async Task ValidateKey()
        {
            if (validating) return;
            string key = keyBox.Text.Trim();
            if (String.IsNullOrWhiteSpace(key)) { status.Text = "Enter your license key to continue."; return; }
            validating = true; verify.Enabled = false; keyBox.Enabled = false;
            status.ForeColor = Color.DimGray; status.Text = "Checking your license…";
            try
            {
                string deviceId = LicenseDevice.Current();
                LicenseResult result = await client.ValidateAsync(key, deviceId, cancellation.Token);
                if (IsDisposed || cancellation.IsCancellationRequested) return;
                if (result.IsActive)
                {
                    try { vault.Save(key); LicenseSession.MarkVerified(key, deviceId);  }
                    catch (Exception) { status.ForeColor = Color.Firebrick; status.Text = "Your license is valid, but it could not be saved on this computer. Check folder permissions and try again."; return; }
                    DialogResult = DialogResult.OK; Close(); return;
                }
                status.ForeColor = Color.Firebrick;
                status.Text = String.IsNullOrWhiteSpace(result.Message) ? "This license is not active. Contact the app owner." : result.Message;
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                if (!IsDisposed && !cancellation.IsCancellationRequested)
                {
                    status.ForeColor = Color.Firebrick;
                    status.Text = ex is IOException ? "Could not verify your license. Check your internet connection and try again." : "License verification failed. Check your key and try again.";
                }
            }
            finally { if (!IsDisposed && !cancellation.IsCancellationRequested) { validating = false; verify.Enabled = true; keyBox.Enabled = true; } }
        }
    }
}
