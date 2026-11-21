using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ClipDownloader
{
    public sealed class CloudPreferences
    {
        public int Revision;
        public int Quality;
        public string[] Names;
    }

    public sealed class CloudPreferencesClient
    {
        private readonly Uri endpoint;
        public CloudPreferencesClient() : this(new Uri("https://autodownloader-license.digital-world-9896a4.workers.dev/api/preferences"), false) { }
        public CloudPreferencesClient(Uri endpoint, bool allowLoopback)
        {
            if (endpoint == null || !endpoint.IsAbsoluteUri || !String.IsNullOrEmpty(endpoint.UserInfo) || !String.IsNullOrEmpty(endpoint.Fragment) ||
                !(endpoint.Scheme == Uri.UriSchemeHttps || (allowLoopback && endpoint.IsLoopback && endpoint.Scheme == Uri.UriSchemeHttp))) throw new ArgumentException("Invalid preference server.");
            this.endpoint = endpoint;
        }
        public async Task<CloudPreferences> ReadAsync(string key, string device, CancellationToken token)
        {
            Dictionary<string, object> data = await RequestAsync(new { key=key, deviceId=device, action="read" }, token);
            object rev, quality, names;
            if (!data.TryGetValue("revision", out rev) || !(rev is int) || (int)rev < 0 || !data.TryGetValue("quality", out quality) || !data.TryGetValue("names", out names)) throw new InvalidDataException("Invalid preference response.");
            if ((int)rev == 0 && quality == null && names == null) return new CloudPreferences { Revision=0 };
            IList values = names as IList;
            if ((int)rev == 0 || !(quality is int) || (int)quality < 0 || (int)quality > 2 || values == null || values.Count != 5) throw new InvalidDataException("Invalid saved preferences.");
            string[] result = new string[5];
            for(int i=0;i<5;i++) { result[i]=values[i] as string; if(!AppSettings.IsValidSlotName(result[i])) throw new InvalidDataException("Invalid saved slot name."); }
            return new CloudPreferences { Revision=(int)rev, Quality=(int)quality, Names=result };
        }
        public async Task<int> WriteAsync(string key, string device, CloudPreferences value, CancellationToken token)
        {
            Dictionary<string, object> data = await RequestAsync(new { key=key, deviceId=device, action="write", revision=value.Revision, quality=value.Quality, names=value.Names }, token);
            object rev; if (!data.TryGetValue("revision",out rev) || !(rev is int) || (int)rev != value.Revision+1) throw new InvalidDataException("Invalid save response."); return (int)rev;
        }
        private async Task<Dictionary<string, object>> RequestAsync(object payload, CancellationToken token)
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            byte[] bytes=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(payload));
            HttpWebRequest request=(HttpWebRequest)WebRequest.Create(endpoint);request.Method="POST";request.ContentType="application/json";request.AllowAutoRedirect=false;request.Timeout=15000;request.ReadWriteTimeout=15000;request.ServicePoint.Expect100Continue=false;
            using(CancellationTokenSource timeout=CancellationTokenSource.CreateLinkedTokenSource(token))
            { timeout.CancelAfter(15000);using(timeout.Token.Register(request.Abort))
                try
                {
                    using(Stream stream=await request.GetRequestStreamAsync().ConfigureAwait(false)) await stream.WriteAsync(bytes,0,bytes.Length,timeout.Token).ConfigureAwait(false);
                    using(HttpWebResponse response=(HttpWebResponse)await request.GetResponseAsync().ConfigureAwait(false))
                    using(Stream input=response.GetResponseStream()) using(MemoryStream buffer=new MemoryStream())
                    {
                        if(response.StatusCode!=HttpStatusCode.OK || response.ContentLength>16384)throw new InvalidDataException("Invalid preference server response.");
                        byte[] chunk=new byte[4096];int count;while((count=await input.ReadAsync(chunk,0,chunk.Length,timeout.Token).ConfigureAwait(false))>0){if(buffer.Length+count>16384)throw new InvalidDataException("Preference response too large.");buffer.Write(chunk,0,count);}
                        Dictionary<string,object> result=new JavaScriptSerializer { MaxJsonLength=16384 }.Deserialize<Dictionary<string,object>>(new UTF8Encoding(false,true).GetString(buffer.ToArray()));
                        if(result==null)throw new InvalidDataException("Invalid preference response.");return result;
                    }
                }
                catch(WebException ex){token.ThrowIfCancellationRequested();var response=ex.Response as HttpWebResponse;if(response!=null && response.StatusCode==HttpStatusCode.Conflict){response.Dispose();throw new PreferenceConflictException();}if(response!=null)response.Dispose();throw new IOException("Could not sync preferences. Try again later.",ex);}
            }
        }
    }
    public sealed class PreferenceConflictException : Exception { }
}
