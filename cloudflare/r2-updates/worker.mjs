const SECURITY_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-resource-policy': 'cross-origin',
};

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WAF_BAD_UA = /\b(sqlmap|nikto|acunetix|nessus|masscan|zgrab|dirbuster|gobuster|wpscan|wfuzz|havij|metasploit)\b/i;
const WAF_ATTACK_PATTERN = /(\bunion\s+(?:all\s+)?select\b|<\s*script\b|\$\{\s*(?:jndi|env|sys|lower|upper)\s*:|169\.254\.169\.254|metadata\.google\.internal|\b(?:gopher|dict|ldap|ldaps|file):\/\/|%00|\x00)/i;
const enc = new TextEncoder();
const crowdsecCache = new Map();

async function secretMatches(supplied, expected) {
  if (typeof expected !== 'string' || expected.length < 16 || typeof supplied !== 'string' || supplied.length < 1 || supplied.length > 256) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(expected), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const suppliedKey = await crypto.subtle.importKey('raw', enc.encode(supplied), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', suppliedKey, enc.encode('clip-safeline-origin'));
  return crypto.subtle.verify('HMAC', key, sig, enc.encode('clip-safeline-origin'));
}

async function isCrowdSecBlocked(ip, env) {
  if (!ip || !env) return false;
  if (env.CROWDSEC_KV && typeof env.CROWDSEC_KV.get === 'function') {
    const val = (await env.CROWDSEC_KV.get(ip)) || (await env.CROWDSEC_KV.get(`ip:${ip}`));
    if (val) {
      if (val === 'ban' || val === '1' || val === 'true') return true;
      try {
        const parsed = JSON.parse(val);
        if (parsed && (parsed.type === 'ban' || parsed.action === 'ban' || parsed.banned === true)) return true;
      } catch {
        return true;
      }
    }
  }
  if (typeof env.CROWDSEC_LAPI_URL === 'string' && env.CROWDSEC_LAPI_URL.startsWith('https://') && typeof env.CROWDSEC_BOUNCER_KEY === 'string' && env.CROWDSEC_BOUNCER_KEY.length >= 16) {
    const now = Date.now();
    const cached = crowdsecCache.get(ip);
    if (cached && now - cached.ts < 60000) return cached.blocked;
    try {
      const base = env.CROWDSEC_LAPI_URL.replace(/\/+$/, '');
      const res = await fetch(`${base}/v1/decisions?ip=${encodeURIComponent(ip)}`, {
        headers: { 'X-Api-Key': env.CROWDSEC_BOUNCER_KEY },
        signal: AbortSignal.timeout(1200),
      });
      if (res.ok) {
        const decisions = await res.json();
        const blocked = Array.isArray(decisions) && decisions.some((d) => d && (d.type === 'ban' || d.type === 'captcha'));
        crowdsecCache.set(ip, { blocked, ts: now });
        return blocked;
      }
    } catch {
      // Fail-open on transient LAPI outage to avoid locking out legitimate updaters.
    }
  }
  return false;
}

function inspectEdgeWaf(request, url) {
  const ua = request.headers.get('user-agent') || '';
  if (WAF_BAD_UA.test(ua)) return 'scanner-ua';
  const inspectText = `${url.pathname}${url.search} ${ua} ${request.headers.get('referer') || ''}`;
  if (WAF_ATTACK_PATTERN.test(inspectText)) return 'l7-payload';
  try {
    const decoded = decodeURIComponent(url.search || '');
    if (WAF_ATTACK_PATTERN.test(decoded)) return 'l7-query-payload';
  } catch {
    return 'malformed-encoding';
  }
  return null;
}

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
  if (pathname === '/android/latest.json') {
    return { key: 'android/latest.json', contentType: 'application/json; charset=utf-8', immutable: false };
  }
  if (pathname === '/engine/latest.json') {
    return { key: 'engine/latest.json', contentType: 'application/json; charset=utf-8', immutable: false };
  }
  if (pathname.startsWith('/v2/packages/')) {
    const file = pathname.slice('/v2/packages/'.length);
    if (!SAFE_SEGMENT.test(file)) return { error: 400 };
    return { key: `v2/packages/${file}`, contentType: 'application/octet-stream', immutable: true };
  }
  if (pathname.startsWith('/android/packages/')) {
    const file = pathname.slice('/android/packages/'.length);
    if (!SAFE_SEGMENT.test(file)) return { error: 400 };
    const contentType = file.toLowerCase().endsWith('.apk')
      ? 'application/vnd.android.package-archive'
      : 'application/octet-stream';
    return { key: `android/packages/${file}`, contentType, immutable: true };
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
    const url = new URL(request.url);
    const clientIp = (request.headers.get('cf-connecting-ip') || '').slice(0, 64);

    if (url.pathname !== '/health' && env && typeof env.SAFELINE_ORIGIN_SECRET === 'string' && env.SAFELINE_ORIGIN_SECRET.length >= 16) {
      const ok = await secretMatches(request.headers.get('x-safeline-origin-secret') || '', env.SAFELINE_ORIGIN_SECRET);
      if (!ok) {
        return textResponse('Forbidden', 403);
      }
    }

    if (await isCrowdSecBlocked(clientIp, env)) {
      return textResponse('Access Denied', 403);
    }

    if (inspectEdgeWaf(request, url)) {
      return textResponse('Forbidden', 403);
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return textResponse('Method Not Allowed', 405, { allow: 'GET, HEAD' });
    }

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
    if (!resolved.immutable) {
      headers.set('access-control-allow-origin', '*');
    }
    if (object.httpEtag) headers.set('etag', object.httpEtag);
    if (typeof object.size === 'number') headers.set('content-length', String(object.size));

    return new Response(request.method === 'HEAD' ? null : object.body, {
      status: 200,
      headers,
    });
  },
};
