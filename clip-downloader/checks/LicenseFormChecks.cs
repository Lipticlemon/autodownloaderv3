using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using ClipDownloader;

internal static class LicenseFormChecks
{
    [STAThread]
    static int Main()
    {
        try {
            string reason = new string('R', 395);
            Run("{\"status\":\"revoked\",\"message\":\""+reason+"\",\"expiresAt\":null}", false, reason);
            Run("{\"status\":\"active\",\"message\":\"OK\",\"expiresAt\":null}", true, "Your license is valid, but it could not be saved");
            Console.WriteLine("PASS full scrollable revocation reason and clear credential-save failure"); return 0;
        } catch(Exception ex) { Console.Error.WriteLine(ex); return 1; }
    }
    static void Run(string reply, bool denyWrite, string expected)
    {
        var listener=new TcpListener(IPAddress.Loopback,0);listener.Start();
        string temp=Path.Combine(Path.GetTempPath(),"clip-license-ui-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(temp);
        string target=Path.Combine(temp,"license.dat");
        if(denyWrite){string blocked=Path.Combine(temp,"not-a-folder");File.WriteAllText(blocked,"fixture");target=Path.Combine(blocked,"license.dat");}
        Task server=Task.Run(delegate {
            using(TcpClient c=listener.AcceptTcpClient())using(NetworkStream s=c.GetStream()){
                var r=new StreamReader(s,Encoding.ASCII,false,1024,true);string line;int len=0;
                while(!String.IsNullOrEmpty(line=r.ReadLine()))if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))len=Int32.Parse(line.Substring(15).Trim());
                char[] chars=new char[len];int n=0;while(n<len){int x=r.Read(chars,n,len-n);if(x==0)break;n+=x;}
                byte[] body=Encoding.UTF8.GetBytes(reply), headers=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "+body.Length+"\r\nConnection: close\r\n\r\n");s.Write(headers,0,headers.Length);s.Write(body,0,body.Length);
            }
        });
        try {
            using(var form=new LicenseForm(new LicenseClient(new Uri("http://127.0.0.1:"+((IPEndPoint)listener.LocalEndpoint).Port+"/api/validate"),true),new LicenseVault(target))) {
                form.Opacity=0;form.Show();Application.DoEvents();
                TextBox key=null,status=null;Button activate=null;
                foreach(Control control in form.Controls){if(control.AccessibleName=="License key")key=control as TextBox;if(control.AccessibleName=="License status")status=control as TextBox;if(control is Button)activate=(Button)control;}
                if(key==null||status==null||activate==null)throw new Exception("Missing accessible license controls.");
                key.Text="CD-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";activate.PerformClick();
                DateTime deadline=DateTime.UtcNow.AddSeconds(10);
                while(DateTime.UtcNow<deadline&&!status.Text.Contains(expected)){Application.DoEvents();Thread.Sleep(10);}
                if(!status.Text.Contains(expected))throw new Exception("Expected status not shown: "+status.Text);
                if(!denyWrite&&(!status.Multiline||!status.ReadOnly||status.ScrollBars!=ScrollBars.Vertical))throw new Exception("Revocation status is not scrollable and readable.");
                if(form.DialogResult==DialogResult.OK)throw new Exception("Denied or unsaved license allowed entry.");
                form.Close();
            }
            server.GetAwaiter().GetResult();
        } finally { listener.Stop(); }
    }
}
