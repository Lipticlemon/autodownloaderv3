using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace ClipDownloader
{
    public sealed class LicenseResult
    {
        public string Status, Message, ExpiresAt;
        public bool IsActive { get { return Status == "active"; } }
    }

    public sealed class LicenseClient
    {
        public const string ProductionUrl = "https://autodownloader-license.digital-world-9896a4.workers.dev/api/validate";
        private readonly Uri endpoint;
        public LicenseClient() : this(new Uri(ProductionUrl), false) { }
        public LicenseClient(Uri endpoint, bool allowLoopbackForTests)
        {
            if (endpoint == null || !endpoint.IsAbsoluteUri || !String.IsNullOrEmpty(endpoint.UserInfo) || !String.IsNullOrEmpty(endpoint.Fragment) ||
                !(endpoint.Scheme == Uri.UriSchemeHttps || (allowLoopbackForTests && endpoint.IsLoopback && endpoint.Scheme == Uri.UriSchemeHttp)))
                throw new ArgumentException("The license server must use HTTPS.");
            this.endpoint = endpoint;
        }
        public async Task<LicenseResult> ValidateAsync(string key, string deviceId, CancellationToken cancellationToken)
        {
            if (String.IsNullOrWhiteSpace(key) || key.Length > 160 || String.IsNullOrWhiteSpace(deviceId) || !Regex.IsMatch(deviceId, "^[a-f0-9]{64}$"))
                throw new ArgumentException("Enter a valid license key.");
            byte[] body = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new { key = key.Trim(), deviceId = deviceId }));
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(endpoint);
            request.Method = "POST"; request.ContentType = "application/json"; request.AllowAutoRedirect = false;
            request.Timeout = 15000; request.ReadWriteTimeout = 15000; request.UserAgent = "ClipDownloader-License/1.0";
            request.ServicePoint.Expect100Continue = false;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            using (CancellationTokenSource timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken))
            {
                timeout.CancelAfter(15000);
                using (timeout.Token.Register(request.Abort))
                {
                    try
                    {
                        using (Stream output = await request.GetRequestStreamAsync().ConfigureAwait(false)) await output.WriteAsync(body, 0, body.Length, timeout.Token).ConfigureAwait(false);
                        using (HttpWebResponse response = (HttpWebResponse)await request.GetResponseAsync().ConfigureAwait(false))
                        {
                            if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > 16384) throw new InvalidDataException("Invalid response from the license server.");
                            using (Stream input = response.GetResponseStream()) using (MemoryStream buffer = new MemoryStream())
                            {
                                byte[] block = new byte[4096]; int count;
                                while ((count = await input.ReadAsync(block, 0, block.Length, timeout.Token).ConfigureAwait(false)) > 0)
                                { if (buffer.Length + count > 16384) throw new InvalidDataException("Invalid response from the license server."); buffer.Write(block, 0, count); }
                                string json = new UTF8Encoding(false, true).GetString(buffer.ToArray());
                                Dictionary<string, object> data = new JavaScriptSerializer { MaxJsonLength = 16384 }.Deserialize<Dictionary<string, object>>(json);
                                object status, message, expires;
                                if (data == null || !data.TryGetValue("status", out status) || !(status is string) ||
                                    Array.IndexOf(new string[] { "active", "revoked", "expired", "device_limit", "invalid" }, (string)status) < 0 ||
                                    !data.TryGetValue("message", out message) || !(message is string) || ((string)message).Length > 1000 ||
                                    !data.TryGetValue("expiresAt", out expires) || (expires != null && !(expires is string)))
                                    throw new InvalidDataException("Invalid response from the license server.");
                                return new LicenseResult { Status = (string)status, Message = (string)message, ExpiresAt = (string)expires };
                            }
                        }
                    }
                    catch (WebException) { cancellationToken.ThrowIfCancellationRequested(); throw new IOException("Could not reach the license server. Check your internet connection and try again."); }
                }
            }
        }
    }

    public sealed class LicenseVault
    {
        private readonly string path;
        public LicenseVault() : this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ClipDownloader", "license.dat")) { }
        public LicenseVault(string path) { this.path = path; }
        public string Load()
        {
            if (!File.Exists(path)) return null;
            byte[] encrypted = File.ReadAllBytes(path);
            if (encrypted.Length > 8192) throw new InvalidDataException("Saved license data is invalid.");
            byte[] plain = ProtectedData.Unprotect(encrypted, null, DataProtectionScope.CurrentUser);
            try { return new UTF8Encoding(false, true).GetString(plain); } finally { Array.Clear(plain, 0, plain.Length); }
        }
        public void Save(string key)
        {
            if (String.IsNullOrWhiteSpace(key) || key.Length > 160) throw new ArgumentException("Invalid license key.");
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path)));
            byte[] plain = Encoding.UTF8.GetBytes(key.Trim());
            try
            {
                byte[] encrypted = ProtectedData.Protect(plain, null, DataProtectionScope.CurrentUser);
                string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try { File.WriteAllBytes(temp, encrypted); if (File.Exists(path)) File.Replace(temp, path, null); else File.Move(temp, path); }
                finally { if (File.Exists(temp)) File.Delete(temp); }
            }
            finally { Array.Clear(plain, 0, plain.Length); }
        }
        public void Clear() { if (File.Exists(path)) File.Delete(path); }
    }

    public static class LicenseDevice
    {
        public static string FromMachineGuid(string machineGuid)
        {
            if (String.IsNullOrWhiteSpace(machineGuid)) throw new InvalidOperationException("Unable to identify this Windows device.");
            using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes("ClipDownloader/license/device/v1:" + machineGuid.Trim().ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
        }
        public static string Current()
        {
            using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
            using (RegistryKey key = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography", false))
            { if (key == null) throw new InvalidOperationException("Unable to identify this Windows device."); return FromMachineGuid(key.GetValue("MachineGuid") as string); }
        }
    }
}
