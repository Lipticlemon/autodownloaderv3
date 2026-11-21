using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using ClipDownloader;

internal static class LicenseChecks
{
    static int Main() {
        try {
            string root = Path.Combine(Path.GetTempPath(), "ClipDownloader-license-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            string path = Path.Combine(root, "credential.dat");
            var vault = new LicenseVault(path);
            string key = "CD-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
            vault.Save(key);
            Assert(vault.Load() == key, "Saved key must round trip");
            Assert(!Encoding.UTF8.GetString(File.ReadAllBytes(path)).Contains(key), "Key must not be stored in plaintext");
            string first = LicenseDevice.FromMachineGuid("fixture-machine");
            Assert(first == LicenseDevice.FromMachineGuid("fixture-machine"), "Same machine ID must be stable");
            Assert(first != LicenseDevice.FromMachineGuid("different-machine"), "Different machines need distinct IDs");
            Assert(!first.Contains("fixture-machine") && first.Length == 64, "Device ID must not expose machine GUID");
            var listener = new TcpListener(IPAddress.Loopback, 0);
            try {
                listener.Start();
                int port = ((IPEndPoint)listener.LocalEndpoint).Port;
                Task worker = Task.Run(delegate {
                    using (TcpClient connection = listener.AcceptTcpClient())
                    using (NetworkStream stream = connection.GetStream()) {
                        var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true);
                        string line; int length = 0;
                        while (!String.IsNullOrEmpty(line = reader.ReadLine())) if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase)) length = Int32.Parse(line.Substring(15).Trim());
                        char[] body = new char[length]; int offset = 0; while (offset < length) { int n = reader.Read(body, offset, length-offset); if (n == 0) break; offset += n; }
                        string request = new string(body, 0, offset);
                        Assert(request.Contains(key) && request.Contains(first), "Request must contain credential and device ID");
                        string json = "{\"status\":\"revoked\",\"message\":\"Disabled for testing\",\"expiresAt\":null}";
                        byte[] bytes = Encoding.UTF8.GetBytes(json);
                        byte[] header = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + bytes.Length + "\r\nConnection: close\r\n\r\n");
                        stream.Write(header, 0, header.Length); stream.Write(bytes, 0, bytes.Length);
                    }
                });
                var client = new LicenseClient(new Uri("http://127.0.0.1:" + port + "/api/validate"), true);
                LicenseResult result = client.ValidateAsync(key, first, CancellationToken.None).GetAwaiter().GetResult();
                worker.GetAwaiter().GetResult();
                Assert(result.Status == "revoked" && result.Message == "Disabled for testing", "Revocation reason must reach the user");
            } finally { listener.Stop(); }
            bool rejected = false; try { new LicenseClient(new Uri("http://example.com/api/validate"), false); } catch (ArgumentException) { rejected = true; }
            Assert(rejected, "Production must reject insecure HTTP");
            LicenseResult active = Reply("{\"status\":\"active\",\"message\":\"OK\",\"expiresAt\":null}", key, first);
            Assert(active.IsActive, "Active status must permit launch");
            rejected = false;
            try { Reply("{\"status\":\"unexpected\",\"message\":\"OK\",\"expiresAt\":null}", key, first); } catch (InvalidDataException) { rejected = true; }
            Assert(rejected, "Unknown server status must fail closed");
            rejected = false;
            try { Reply("{\"status\":\"active\"}", key, first); } catch (InvalidDataException) { rejected = true; }
            Assert(rejected, "Incomplete active response must fail closed");
            vault.Clear(); Assert(vault.Load() == null, "Clearing removes stored credential");
            Console.WriteLine("PASS encrypted vault, stable device identifier, live validation, revocation message, HTTPS enforcement"); return 0;
        } catch (Exception ex) { Console.Error.WriteLine(ex); return 1; }
    }
    static LicenseResult Reply(string json, string key, string id) {
        var listener = new TcpListener(IPAddress.Loopback, 0); listener.Start();
        try {
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            Task worker = Task.Run(delegate {
                using (TcpClient connection = listener.AcceptTcpClient()) using (NetworkStream stream = connection.GetStream()) {
                    var reader = new StreamReader(stream, Encoding.ASCII, false, 1024, true);
                    string line; int length=0;
                    while (!String.IsNullOrEmpty(line=reader.ReadLine())) if (line.StartsWith("Content-Length:",StringComparison.OrdinalIgnoreCase)) length=Int32.Parse(line.Substring(15).Trim());
                    char[] body=new char[length]; int read=0; while(read<length){int n=reader.Read(body,read,length-read);if(n==0)break;read+=n;}
                    byte[] bytes=Encoding.UTF8.GetBytes(json); byte[] header=Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "+bytes.Length+"\r\nConnection: close\r\n\r\n");
                    stream.Write(header,0,header.Length);stream.Write(bytes,0,bytes.Length);
                }
            });
            try { return new LicenseClient(new Uri("http://127.0.0.1:"+port+"/api/validate"),true).ValidateAsync(key,id,CancellationToken.None).GetAwaiter().GetResult(); }
            finally { worker.GetAwaiter().GetResult(); }
        } finally { listener.Stop(); }
    }
    static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }
}
