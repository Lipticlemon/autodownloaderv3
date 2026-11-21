const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'",
  'x-frame-options': 'DENY',
};

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function textResponse(body, status = 404, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function resolveKey(rawPathname) {
  if (rawPathname.includes('\\') || rawPathname.includes('%2f') || rawPathname.includes('%2F') || rawPathname.includes('%5c') || rawPathname.includes('%5C') || rawPathname.includes('..')) {
    return { error: 400 };
  }
  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    return { error: 400 };
  }
  if (pathname.includes('..') || pathname.includes('\\') || pathname.includes('\0')) {
    return { error: 400 };
  }

  if (pathname === '/v2/latest.json') {
    return { key: 'v2/latest.json', contentType: 'application/json; charset=utf-8', immutable: false };
  }
  if (pathname === '/engine/latest.json') {
    return { key: 'engine/latest.json', contentType: 'application/json; charset=utf-8', immutable: false };
  }
  if (pathname.startsWith('/v2/packages/')) {
    const file = pathname.slice('/v2/packages/'.length);
    if (!SAFE_SEGMENT.test(file)) return { error: 400 };
    return { key: `v2/packages/${file}`, contentType: 'application/octet-stream', immutable: true };
  }
  if (pathname.startsWith('/engine/')) {
    const file = pathname.slice('/engine/'.length);
    if (!SAFE_SEGMENT.test(file)) return { error: 400 };
    return { key: `engine/${file}`, contentType: 'application/octet-stream', immutable: true };
  }
  return { error: 404 };
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return textResponse('Method Not Allowed', 405, { allow: 'GET, HEAD' });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
      return jsonResponse({ service: 'autodownloader-r2', ok: true });
    }

    const resolved = resolveKey(url.pathname);
    if (resolved.error) {
      return textResponse(resolved.error === 400 ? 'Bad Request' : 'Not Found', resolved.error);
    }

    if (!env || !env.RELEASES) {
      return textResponse('Storage binding unavailable', 503);
    }

    const object = request.method === 'HEAD'
      ? await env.RELEASES.head(resolved.key)
      : await env.RELEASES.get(resolved.key);

    if (!object) {
      return textResponse('Not Found', 404);
    }

    const headers = new Headers(SECURITY_HEADERS);
    headers.set('content-type', (object.httpMetadata && object.httpMetadata.contentType) || resolved.contentType);
    headers.set('cache-control', resolved.immutable ? 'public, max-age=31536000, immutable' : 'no-store');
    if (object.httpEtag) headers.set('etag', object.httpEtag);
    if (typeof object.size === 'number') headers.set('content-length', String(object.size));

    return new Response(request.method === 'HEAD' ? null : object.body, {
      status: 200,
      headers,
    });
  },
};
