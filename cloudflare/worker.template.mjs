// Generated deployments contain only public release data and a signed envelope.
// There is deliberately no HTTP publishing endpoint or credential in this Worker.
const release = __MANIFEST_JSON__;
const envelope = __ENVELOPE_JSON__;
const packageBase64 = __PACKAGE_BASE64_JSON__;
const packagePath = '/packages/' + release.version + '.zip';

export default {
  async fetch(request) {
    const headers = {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
    }
    const path = new URL(request.url).pathname;
    if (path === '/latest.json') {
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(envelope), {
        headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (path === packagePath) {
      const binary = request.method === 'HEAD' ? null : Uint8Array.from(atob(packageBase64), c => c.charCodeAt(0));
      return new Response(binary, { headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Length': String(release.size),
        'Content-Disposition': 'attachment; filename="ClipDownloader-' + release.version + '.zip"',
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: '"' + release.sha256 + '"',
      } });
    }
    if (path === '/health') {
      return new Response(request.method === 'HEAD' ? null : JSON.stringify({ app: 'Clip Downloader', version: release.version, channel: 'stable' }), {
        headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    return new Response(request.method === 'HEAD' ? null : 'Not found', { status: 404, headers: { ...headers, 'Cache-Control': 'no-store' } });
  },
};
