using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using ClipDownloader;
internal class ConcurrentNameRepro {
  static int Main(){
    Process server=null;
    try {
      string root=AppDomain.CurrentDomain.BaseDirectory;
      string output=Path.Combine(root,"concurrent-"+Guid.NewGuid().ToString("N"));
      Directory.CreateDirectory(output);
      server=Process.Start(new ProcessStartInfo(@"C:\Program Files\nodejs\node.exe",DownloaderEngine.QuoteArgument(Path.Combine(root,"concurrent-server.js"))+" "+DownloaderEngine.QuoteArgument(root)) {UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true});
      string url=server.StandardOutput.ReadLine();
      Console.WriteLine("Output="+output);
      Console.WriteLine("first="+Hash(Path.Combine(root,"first.mp4"))+" second="+Hash(Path.Combine(root,"second.mp4")));
      using(var timeout=new CancellationTokenSource(30000)){
        var engine=new DownloaderEngine();
        Task a=Run(engine,new DownloadRequest{Url=url+"/first.mp4",Folder=output,FileName="Same name"},timeout.Token,"A");
        Task b=Run(engine,new DownloadRequest{Url=url+"/second.mp4",Folder=output,FileName="Same name"},timeout.Token,"B");
        Task.WhenAll(a,b).GetAwaiter().GetResult();
      }
      foreach(string f in Directory.GetFiles(output)) Console.WriteLine("FILE "+Path.GetFileName(f)+" "+new FileInfo(f).Length+" "+Hash(f));
      return 0;
    } catch(Exception ex) {Console.WriteLine("FAIL "+ex);return 1;}
    finally {if(server!=null){try{if(!server.HasExited)server.Kill();server.WaitForExit(5000);}catch{}server.Dispose();}}
  }
  static async Task Run(DownloaderEngine e,DownloadRequest r,CancellationToken t,string name){
    try { await e.DownloadAsync(r,new Immediate(p=>{if(p.Stage=="Completed")Console.WriteLine(name+" completed "+p.OutputPath);}),t); }
    catch(Exception ex){Console.WriteLine(name+" ERROR "+ex.Message);}
  }
  static string Hash(string p){using(var sha=SHA256.Create())using(var stream=File.OpenRead(p))return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");}
  class Immediate:IProgress<DownloadProgress>{Action<DownloadProgress> a;public Immediate(Action<DownloadProgress>x){a=x;}public void Report(DownloadProgress p){a(p);}}
}
