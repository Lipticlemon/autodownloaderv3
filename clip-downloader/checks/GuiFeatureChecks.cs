using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;
using ClipDownloader;
internal static class GuiFeatureChecks
{
    [STAThread]
    private static int Main()
    {
        try
        {
            Application.EnableVisualStyles();
            using (MainForm form = new MainForm(new DownloaderEngine(), new AppSettings(), null))
            {
                form.PreviewMode = true;
                form.StartPosition = FormStartPosition.Manual;
                form.Location = new Point(-10000, -10000);
                form.ShowInTaskbar = false;
                form.Show();
                Application.DoEvents();
                List<Control> controls = new List<Control>();
                Collect(form, controls);
                foreach (string name in new string[] { "Auto-update downloader", "Auto-update app" })
                    if (!controls.OfType<CheckBox>().Any(x => x.Text == name)) throw new InvalidOperationException("Missing control: " + name);
                if (!controls.OfType<Button>().Any(x => x.Text == "Supported sites")) throw new InvalidOperationException("Supported sites is missing.");
                if (!controls.OfType<TextBox>().Any(x => x.AccessibleName == "Video file name (optional)")) throw new InvalidOperationException("Filename input is missing.");
                form.Close();
            }
            Console.WriteLine("PASS native .NET GUI feature checks; real user preferences were not loaded.");
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e); return 1; }
    }
    private static void Collect(Control parent, List<Control> result)
    { foreach (Control child in parent.Controls) { result.Add(child); Collect(child, result); } }
}
