using System; using System.IO; using System.Net; using System.Net.Sockets; using System.Text; using System.Threading; using System.Threading.Tasks; using ClipDownloader;
internal static class CloudPreferencesChecks {
 static void Assert(bool x,string message){if(!x)throw new Exception(message);}
 static void Main(){
  var listener=new TcpListener(IPAddress.Loopback,0);listener.Start();int port=((IPEndPoint)listener.LocalEndpoint).Port;
  Task server=Task.Run(delegate{for(int i=0;i<3;i++){using(var c=listener.AcceptTcpClient())using(var s=c.GetStream()){
   var reader=new StreamReader(s,Encoding.ASCII,false,1024,true);string line;int length=0;while(!String.IsNullOrEmpty(line=reader.ReadLine()))if(line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase))length=Int32.Parse(line.Substring(15).Trim());char[] body=new char[length];int offset=0;while(offset<length){int n=reader.Read(body,offset,length-offset);if(n==0)break;offset+=n;}
   string request=new string(body,0,offset);Assert(!request.Contains("folderSlots")&&!request.Contains("downloadFolder"),"Folder path leaked to server.");
   string json=i==0?"{\"revision\":2,\"quality\":1,\"names\":[\"A\",\"B\",\"C\",\"D\",\"E\"]}":i==1?"{\"revision\":3}":"{\"error\":\"conflict\"}";
   byte[] output=Encoding.UTF8.GetBytes(json),header=Encoding.ASCII.GetBytes("HTTP/1.1 "+(i==2?"409 Conflict":"200 OK")+"\r\nContent-Type: application/json\r\nContent-Length: "+output.Length+"\r\nConnection: close\r\n\r\n");s.Write(header,0,header.Length);s.Write(output,0,output.Length);
  }}});
  try{var client=new CloudPreferencesClient(new Uri("http://127.0.0.1:"+port+"/api/preferences"),true);var read=client.ReadAsync("key","device",CancellationToken.None).GetAwaiter().GetResult();Assert(read.Revision==2&&read.Quality==1&&read.Names[4]=="E","Read failed");Assert(client.WriteAsync("key","device",read,CancellationToken.None).GetAwaiter().GetResult()==3,"Write failed");bool conflict=false;try{client.WriteAsync("key","device",read,CancellationToken.None).GetAwaiter().GetResult();}catch(PreferenceConflictException){conflict=true;}Assert(conflict,"Conflict was not detected");server.GetAwaiter().GetResult();Console.WriteLine("PASS cloud preferences read, write, conflict, and folder-path exclusion");}finally{listener.Stop();}
 }
}
