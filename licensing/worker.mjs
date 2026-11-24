// Deploy with a single SQLite-backed Durable Object binding named LICENSES,
// a high-entropy secret_text binding named ADMIN_TOKEN, and an optional Ed25519
// PKCS#8 base64 secret_text binding named LICENSE_SIGNING_PRIVATE_KEY. Never commit secrets.
const enc = new TextEncoder();
const BASE_SEC_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const json = (value, status = 200, extraHeaders = {}) => new Response(JSON.stringify(value), { status, headers: { ...BASE_SEC_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders } });
const fail = (message, status = 400, extraHeaders = {}) => json({ error: message }, status, extraHeaders);
const WAF_BAD_UA = /\b(sqlmap|nikto|acunetix|nessus|masscan|zgrab|dirbuster|gobuster|wpscan|wfuzz|havij|metasploit)\b/i;
const WAF_ATTACK_PATTERN = /(\bunion\s+(?:all\s+)?select\b|(?:'|%27)\s*(?:or|and)\s+['"]?\d+['"]?\s*=\s*['"]?\d+|;\s*(?:drop|alter|truncate|delete)\s+(?:table|database)\b|\b(?:sleep|benchmark|waitfor\s+delay)\s*\(|\binformation_schema\b|<\s*script\b|<\s*(?:iframe|object|embed|svg)\b[^>]*\bon\w+\s*=|\bon(?:error|load|mouseover|focus|click)\s*=|\$\{\s*(?:jndi|env|sys|lower|upper)\s*:|169\.254\.169\.254|metadata\.google\.internal|\b(?:gopher|dict|ldap|ldaps|file):\/\/|(?:^|[;&|]\s*)(?:cat\s+\/etc\/passwd|cmd\.exe\s+\/c|powershell\s+-enc)|%00|\x00|\.\.\/|\.\.\\|%2e%2e%2f|%2e%2e%5c)/i;
const WAF_JS_PROTO_PATTERN = /\bjavascript\s*:/i;
const crowdsecEdgeCache = new Map();
const wafBannedEdgeCache = new Map();
async function verifySafeLineOrigin(request, env, route) {
  if (route === '/health') return true;
  if (!env || typeof env.SAFELINE_ORIGIN_SECRET !== 'string' || env.SAFELINE_ORIGIN_SECRET.length < 16) return true;
  const supplied = request.headers.get('x-safeline-origin-secret') || '';
  if (supplied.length < 1 || supplied.length > 256) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SAFELINE_ORIGIN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const suppliedKey = await crypto.subtle.importKey('raw', enc.encode(supplied), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', suppliedKey, enc.encode('clip-safeline-origin'));
  return crypto.subtle.verify('HMAC', key, sig, enc.encode('clip-safeline-origin'));
}
async function checkCrowdSecBlocked(ip, env) {
  if (!ip || !env) return false;
  if (env.CROWDSEC_KV && typeof env.CROWDSEC_KV.get === 'function') {
    const val = (await env.CROWDSEC_KV.get(ip)) || (await env.CROWDSEC_KV.get('ip:' + ip));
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
    const cached = crowdsecEdgeCache.get(ip);
    if (cached && now - cached.ts < 60000) return cached.blocked;
    try {
      const base = env.CROWDSEC_LAPI_URL.replace(/\/+$/, '');
      const res = await fetch(`${base}/v1/decisions?ip=${encodeURIComponent(ip)}`, {
        headers: { 'X-Api-Key': env.CROWDSEC_BOUNCER_KEY },
        signal: AbortSignal.timeout(1200),
      });
      if (res.ok) {
        const decisions = await res.json();
        const blocked = Array.isArray(decisions) && decisions.some(d => d && (d.type === 'ban' || d.type === 'captcha'));
        crowdsecEdgeCache.set(ip, { blocked, ts: now });
        return blocked;
      }
    } catch {}
  }
  return false;
}
function inspectEdgeWaf(request, url, rawBody = '', route = '') {
  const ua = request.headers.get('user-agent') || '';
  if (WAF_BAD_UA.test(ua)) return 'scanner-ua';
  const ref = request.headers.get('referer') || '';
  let decodedQuery = '';
  try { decodedQuery = decodeURIComponent(url.search || ''); } catch { return 'malformed-query'; }
  const headerAndUrl = `${url.pathname}${url.search} ${decodedQuery} ${ua} ${ref}`;
  if (WAF_ATTACK_PATTERN.test(headerAndUrl) || WAF_JS_PROTO_PATTERN.test(headerAndUrl)) return 'l7-header-or-url';
  if (rawBody) {
    if (WAF_ATTACK_PATTERN.test(rawBody)) return 'l7-body';
    if (route !== '/api/admin/site-save' && WAF_JS_PROTO_PATTERN.test(rawBody)) return 'l7-body-js';
  }
  return null;
}
async function readRawBody(request, maxBytes = 4096) {
  if (!request.body) throw Error('Missing request body.');
  const reader = request.body.getReader(); let size = 0; const parts = [];
  for (;;) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>maxBytes){await reader.cancel();throw Error('Request body too large.');} parts.push(value); }
  const bytes=new Uint8Array(size); let offset=0; for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
async function digest(value) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join(''); }
async function authenticated(token, secret) {
  if(typeof secret!=='string'||secret.length<32||typeof token!=='string'||token.length<1||token.length>256) return false;
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const suppliedKey=await crypto.subtle.importKey('raw',enc.encode(token),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const actual=await crypto.subtle.sign('HMAC',suppliedKey,enc.encode('clip-admin-auth'));
  return crypto.subtle.verify('HMAC',key,actual,enc.encode('clip-admin-auth'));
}
function b64(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function unb64(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
function stdB64(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes)));}
function fromStdB64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
async function sessionKey(secret){return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
const SESSION_SECONDS=4*3600, REMEMBER_SECONDS=30*86400;
async function newSession(secret,seconds){const value=String(Date.now()+seconds*1000)+'.'+b64(crypto.getRandomValues(new Uint8Array(24)));return value+'.'+b64(await crypto.subtle.sign('HMAC',await sessionKey(secret),enc.encode(value)));}
async function validSession(request,secret){if(typeof secret!=='string'||secret.length<32)return false;const match=(request.headers.get('cookie')||'').match(/(?:^|;\s*)clip_admin=([^;]+)/);if(!match)return false;const parts=match[1].split('.');if(parts.length!==3||!/^\d{13}$/.test(parts[0])||!/^[A-Za-z0-9_-]{32}$/.test(parts[1])||!/^[A-Za-z0-9_-]{43}$/.test(parts[2]))return false;const expires=Number(parts[0]);if(expires<=Date.now()||expires>Date.now()+REMEMBER_SECONDS*1000)return false;try{return await crypto.subtle.verify('HMAC',await sessionKey(secret),unb64(parts[2]),enc.encode(parts[0]+'.'+parts[1]));}catch{return false;}}
function validKey(key){return typeof key==='string'&&/^CD-[A-Za-z0-9_-]{32}$/.test(key.trim());}
function validResellerKey(key){return typeof key==='string'&&/^RS-[A-Za-z0-9_-]{32}$/.test(key.trim());}
function validResellerId(id){return typeof id==='string'&&/^RSL-[0-9a-f-]{36}$/.test(id);}
function validDevice(id){return typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);}
function validNonce(nonce){return typeof nonce==='string'&&/^[a-f0-9]{16,64}$/i.test(nonce);}
function parseAppSemver(v){if(typeof v!=='string')return null;const m=v.trim().replace(/^v/i,'').match(/^(\d+)\.(\d+)(?:\.(\d+))?/);return m?[Number(m[1]),Number(m[2]),Number(m[3]||0)]:null;}
function isAppVersionOutdated(clientVersion,minVersion){const min=parseAppSemver(minVersion);if(!min)return false;const cur=parseAppSemver(clientVersion);if(!cur)return true;for(let i=0;i<3;i++){if(cur[i]!==min[i])return cur[i]<min[i];}return false;}
function validSha256Hex(v){return typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);}
function validReferralCode(code){return typeof code==='string'&&/^REF-[A-Z0-9]{6,10}$/.test(code.trim().toUpperCase());}
function generateReferralCode(){const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';const bytes=crypto.getRandomValues(new Uint8Array(6));let out='REF-';for(let i=0;i<bytes.length;i++)out+=alphabet[bytes[i]%alphabet.length];return out;}
async function signLicenseProof(privateKeyB64,{nonce,deviceId,expiresAt}){if(typeof privateKeyB64!=='string'||!privateKeyB64.trim()||!validNonce(nonce))return null;const cleaned=privateKeyB64.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s+/g,'');const key=await crypto.subtle.importKey('pkcs8',fromStdB64(cleaned),{name:'Ed25519'},false,['sign']);const issuedAt=Math.floor(Date.now()/1000);const canonical=`clip-license-v2|${nonce}|${deviceId}|active|${expiresAt||''}|${issuedAt}`;const sig=await crypto.subtle.sign('Ed25519',key,enc.encode(canonical));return {nonce,issuedAt,signature:stdB64(sig)};}
async function signReferralPermit(privateKeyB64,{nonce,deviceId,remainingClips,urlHash=null}){if(typeof privateKeyB64!=='string'||!privateKeyB64.trim()||!validNonce(nonce))return null;const cleaned=privateKeyB64.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s+/g,'');const key=await crypto.subtle.importKey('pkcs8',fromStdB64(cleaned),{name:'Ed25519'},false,['sign']);const issuedAt=Math.floor(Date.now()/1000);if(urlHash&&validSha256Hex(urlHash)){const canonical=`clip-referral-v3|${nonce}|${deviceId}|${remainingClips}|${urlHash}|${issuedAt}`;const sig=await crypto.subtle.sign('Ed25519',key,enc.encode(canonical));return {version:3,nonce,issuedAt,remainingClips,urlHash,signature:stdB64(sig)};}const canonical=`clip-referral-v2|${nonce}|${deviceId}|${remainingClips}|${issuedAt}`;const sig=await crypto.subtle.sign('Ed25519',key,enc.encode(canonical));return {version:2,nonce,issuedAt,remainingClips,signature:stdB64(sig)};}
function safeEngineFormatSelector(raw,fallback){if(typeof raw!=='string')return fallback;const t=raw.trim();if(!t||t.length>140||!/^[A-Za-z0-9*+\/[\]^=<>._:-]+$/.test(t)||t.startsWith('-'))return fallback;return t;}
function runtimePolicyConfig(env){const rawHash=typeof env?.ENGINE_SHA256==='string'?env.ENGINE_SHA256.trim().toLowerCase():'';const engineSha256=validSha256Hex(rawHash)?rawHash:'';const rawFrag=Number(env?.ENGINE_MAX_FRAGMENTS);const maxFragments=Number.isInteger(rawFrag)&&rawFrag>=1&&rawFrag<=8?rawFrag:4;const formatH264=safeEngineFormatSelector(env?.ENGINE_FORMAT_H264,'bv*[vcodec^=avc1]{filter}+ba[ext=m4a]/b[ext=mp4]{filter}/b{filter}');const formatStandard=safeEngineFormatSelector(env?.ENGINE_FORMAT_STANDARD,'bv*{filter}+ba/b{filter}');return {engineSha256,maxFragments,formatH264,formatStandard};}
async function signRuntimePolicy(privateKeyB64,env,{nonce,deviceId,mode,ttlSecs}){if(typeof privateKeyB64!=='string'||!privateKeyB64.trim()||!validNonce(nonce))return null;const cleaned=privateKeyB64.replace(/-----BEGIN [^-]+-----|-----END [^-]+-----|\s+/g,'');const key=await crypto.subtle.importKey('pkcs8',fromStdB64(cleaned),{name:'Ed25519'},false,['sign']);const issuedAt=Math.floor(Date.now()/1000);const expiresAt=issuedAt+Math.max(60,Math.min(3600,ttlSecs||1200));const cfg=runtimePolicyConfig(env);const canonical=`clip-policy-v1|${nonce}|${deviceId}|${mode}|${issuedAt}|${expiresAt}|${cfg.engineSha256}|${cfg.maxFragments}|${cfg.formatH264}|${cfg.formatStandard}`;const sig=await crypto.subtle.sign('Ed25519',key,enc.encode(canonical));return {version:1,nonce,mode,issuedAt,expiresAt,engineSha256:cfg.engineSha256||null,maxFragments:cfg.maxFragments,formatH264:cfg.formatH264,formatStandard:cfg.formatStandard,signature:stdB64(sig)};}
function randomKey(){const b=crypto.getRandomValues(new Uint8Array(24)); return 'CD-'+btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function randomResellerKey(){const b=crypto.getRandomValues(new Uint8Array(24)); return 'RS-'+btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
const RESELLER_SESSION_SECONDS=8*3600, RESELLER_REMEMBER_SECONDS=30*86400;
async function resellerSessionKey(secret){return crypto.subtle.importKey('raw',enc.encode('clip-reseller-session-v1:'+secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
async function newResellerSession(secret,resellerId,keyVersion,seconds=RESELLER_SESSION_SECONDS){const expMs=Date.now()+seconds*1000;const exp=String(expMs);const nonce=b64(crypto.getRandomValues(new Uint8Array(18)));const payload=`${resellerId}.${keyVersion}.${exp}.${nonce}`;const sig=b64(await crypto.subtle.sign('HMAC',await resellerSessionKey(secret),enc.encode(payload)));return {token:`${payload}.${sig}`,expiresAt:new Date(expMs).toISOString()};}
async function parseResellerSession(request,secret){if(typeof secret!=='string'||secret.length<32)return null;const auth=request.headers.get('authorization')||'';if(!auth.startsWith('Bearer '))return null;const token=auth.slice(7).trim();const parts=token.split('.');if(parts.length!==5)return null;const [resellerId,verStr,expStr,nonce,sig]=parts;if(!validResellerId(resellerId)||!/^\d{1,6}$/.test(verStr)||!/^\d{13}$/.test(expStr)||!/^[A-Za-z0-9_-]{24}$/.test(nonce)||!/^[A-Za-z0-9_-]{43}$/.test(sig))return null;const exp=Number(expStr);if(exp<=Date.now()||exp>Date.now()+RESELLER_REMEMBER_SECONDS*1000+60000)return null;try{const ok=await crypto.subtle.verify('HMAC',await resellerSessionKey(secret),unb64(sig),enc.encode(`${resellerId}.${verStr}.${expStr}.${nonce}`));return ok?{resellerId,keyVersion:Number(verStr)}:null;}catch{return null;}}
const SHARED_SUFFIXES=new Set(['workers.dev','pages.dev','run.app','github.io','netlify.app','vercel.app','appspot.com','herokuapp.com','onrender.com','fly.dev','web.app','firebaseapp.com','co.uk','org.uk','ac.uk','com.au','net.au','org.au','com.ph','net.ph','org.ph','com.sg','com.my','com.br','com.mx','co.jp','co.kr','co.in','co.nz','co.za']);
function isAllowedResellerOrigin(origin,requestOrigin,env){if(!origin)return true;if(origin===requestOrigin)return true;const extra=typeof env?.RESELLER_ORIGIN==='string'?env.RESELLER_ORIGIN.split(',').map(s=>s.trim()).filter(Boolean):[];if(extra.includes(origin))return true;try{const u=new URL(origin);if((u.protocol==='http:'||u.protocol==='https:')&&(u.hostname==='localhost'||u.hostname==='127.0.0.1'))return true;if(u.protocol==='https:'&&(u.hostname.endsWith('.digital-world-9896a4.workers.dev')||u.hostname.endsWith('.run.app')))return true;if(u.protocol==='https:'&&requestOrigin){const r=new URL(requestOrigin);if(r.protocol==='https:'&&!r.hostname.endsWith('.workers.dev')&&!r.hostname.endsWith('.run.app')){const reqParts=r.hostname.toLowerCase().split('.');if(reqParts.length>=3&&['admin','api','license','licensing','panel'].includes(reqParts[0])){const root=reqParts.slice(1).join('.');if(!SHARED_SUFFIXES.has(root)){const oHost=u.hostname.toLowerCase();if(oHost===root||oHost==='www.'+root||oHost==='reseller.'+root||oHost==='partners.'+root)return true;}}}}}catch{}return false;}
function withCors(response,origin){if(!origin)return response;const headers=new Headers(response.headers);headers.set('access-control-allow-origin',origin);headers.set('access-control-allow-methods','POST, OPTIONS');headers.set('access-control-allow-headers','content-type, authorization');headers.set('vary','Origin');return new Response(response.body,{status:response.status,statusText:response.statusText,headers});}
function formatResellerRow(row,licenseKey=''){const total=Number(row?.credits_total||0),used=Number(row?.credits_used||0),remaining=Math.max(0,total-used);return row?{id:row.id,name:row.name,contact:row.contact||'',licenseKey:licenseKey||'',pointsTotal:total,pointsUsed:used,pointsRemaining:remaining,creditsTotal:total,creditsUsed:used,creditsRemaining:remaining,maxDaysPerKey:Number(row.max_days_per_key||365),allowLifetime:!!row.allow_lifetime,maxDevicesPerKey:Number(row.max_devices_per_key||3),days:Number(row.days||0),createdAt:row.created_at,expiresAt:row.expires_at||null,enabled:!!row.enabled,keyVersion:Number(row.key_version||1),message:row.message||''}:null;}
async function vaultAesKey(secret){if(typeof secret!=='string'||secret.length<32)return null;const raw=await crypto.subtle.digest('SHA-256',enc.encode('clip-license-key-vault-v1:'+secret));return crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']);}
async function encryptKeyForVault(plainKey,secret){if(typeof plainKey!=='string'||!plainKey)return '';const aesKey=await vaultAesKey(secret);if(!aesKey)return '';const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},aesKey,enc.encode(plainKey));return 'v1.'+b64(iv)+'.'+b64(cipher);}
async function decryptKeyFromVault(stored,secret){if(typeof stored!=='string'||!stored.startsWith('v1.'))return '';const parts=stored.split('.');if(parts.length!==3)return '';const aesKey=await vaultAesKey(secret);if(!aesKey)return '';try{const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(parts[1])},aesKey,unb64(parts[2]));return new TextDecoder('utf-8',{fatal:true}).decode(plain);}catch{return '';}}
const DEFAULT_POINTS_CONFIG={tier7Days:3,tier30Days:10,tier90Days:25,tier180Days:45,tier365Days:80,lifetimePoints:150,extraDevicePercent:50,updatedAt:null};
function validatePointsConfig(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const tier7Days=Number(input.tier7Days);
  const tier30Days=Number(input.tier30Days);
  const tier90Days=Number(input.tier90Days);
  const tier180Days=Number(input.tier180Days);
  const tier365Days=Number(input.tier365Days);
  const lifetimePoints=Number(input.lifetimePoints);
  const extraDevicePercent=Number(input.extraDevicePercent);
  const ints=[tier7Days,tier30Days,tier90Days,tier180Days,tier365Days,lifetimePoints];
  if(!ints.every(n=>Number.isInteger(n)&&n>=1&&n<=100000))return null;
  if(!Number.isInteger(extraDevicePercent)||extraDevicePercent<0||extraDevicePercent>200)return null;
  return {tier7Days,tier30Days,tier90Days,tier180Days,tier365Days,lifetimePoints,extraDevicePercent};
}
function calculateLicensePoints(days,maxDevices,cfg=DEFAULT_POINTS_CONFIG){
  const c=cfg||DEFAULT_POINTS_CONFIG;
  let basePoints=0;
  if(days===0)basePoints=c.lifetimePoints;
  else if(days<=7)basePoints=c.tier7Days;
  else if(days<=30)basePoints=c.tier30Days;
  else if(days<=90)basePoints=c.tier90Days;
  else if(days<=180)basePoints=c.tier180Days;
  else if(days<=365)basePoints=c.tier365Days;
  else basePoints=Math.ceil(days/365)*c.tier365Days;
  const extraDevices=Math.max(0,maxDevices-1);
  const perExtraDevice=extraDevices>0&&c.extraDevicePercent>0?Math.max(1,Math.ceil((basePoints*c.extraDevicePercent)/100)):0;
  const extraDevicePoints=extraDevices*perExtraDevice;
  return {basePoints,extraDevices,perExtraDevice,extraDevicePoints,totalPoints:basePoints+extraDevicePoints};
}
function safeMessage(value){return typeof value==='string'&&value.length<=400&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value);}
function safeReason(value){if(typeof value!=='string')return false;const trimmed=value.trim();return trimmed.length>=5&&trimmed.length<=500&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed);}
function formatResetRow(row){return row?{id:row.id,status:row.status,reason:row.reason,adminNote:row.admin_note||'',createdAt:row.created_at,resolvedAt:row.resolved_at||null,notified:!!row.notified}:null;}
function safeShortText(value,max=160){return typeof value==='string'&&value.trim().length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);}
function safeHref(value){if(typeof value!=='string')return false;const s=value.trim();if(!s)return true;if(s.length>400||/[\u0000-\u001f\u007f\s]/.test(s))return false;try{const u=new URL(s);return u.protocol==='https:'||u.protocol==='http:'||u.protocol==='mailto:';}catch{return false;}}
const DEFAULT_REFERRAL_CONFIG={enabled:true,starterClips:2,referrerRewardClips:5,refereeRewardClips:3,maxReferralsPerAccount:50,updatedAt:null};
function validateReferralConfig(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const enabled=!!input.enabled;
  const starterClips=Number(input.starterClips);
  const referrerRewardClips=Number(input.referrerRewardClips);
  const refereeRewardClips=Number(input.refereeRewardClips);
  const maxReferralsPerAccount=Number(input.maxReferralsPerAccount);
  if(!Number.isInteger(starterClips)||starterClips<0||starterClips>100)return null;
  if(!Number.isInteger(referrerRewardClips)||referrerRewardClips<0||referrerRewardClips>100)return null;
  if(!Number.isInteger(refereeRewardClips)||refereeRewardClips<0||refereeRewardClips>100)return null;
  if(!Number.isInteger(maxReferralsPerAccount)||maxReferralsPerAccount<1||maxReferralsPerAccount>1000)return null;
  return {enabled,starterClips,referrerRewardClips,refereeRewardClips,maxReferralsPerAccount};
}

const FALLBACK_USD_RATES={USD:1,EUR:0.92,GBP:0.79,PHP:58.2,JPY:154.5,KRW:1395,INR:84.4,AUD:1.54,CAD:1.4,SGD:1.34,MYR:4.46,IDR:15850,THB:34.6,VND:25400,BRL:5.8,MXN:20.3,CHF:0.88,SEK:10.9,NOK:11.05,DKK:6.88,PLN:4.08,TRY:34.5,AED:3.67,SAR:3.75,ZAR:18.1,NZD:1.69,HKD:7.78,TWD:32.5,CNY:7.24,CZK:23.3,HUF:377,ILS:3.72,CLP:975,COP:4410,PEN:3.78,NGN:1660,PKR:278,BDT:119.5};
const COUNTRY_TO_CURRENCY={US:'USD',PR:'USD',GU:'USD',EC:'USD',SV:'USD',PA:'USD',PH:'PHP',GB:'GBP',UK:'GBP',JP:'JPY',KR:'KRW',IN:'INR',AU:'AUD',CA:'CAD',SG:'SGD',MY:'MYR',ID:'IDR',TH:'THB',VN:'VND',BR:'BRL',MX:'MXN',CH:'CHF',LI:'CHF',SE:'SEK',NO:'NOK',DK:'DKK',PL:'PLN',TR:'TRY',AE:'AED',SA:'SAR',ZA:'ZAR',NZ:'NZD',HK:'HKD',TW:'TWD',CN:'CNY',CZ:'CZK',HU:'HUF',IL:'ILS',CL:'CLP',CO:'COP',PE:'PEN',NG:'NGN',PK:'PKR',BD:'BDT',AT:'EUR',BE:'EUR',CY:'EUR',DE:'EUR',EE:'EUR',ES:'EUR',FI:'EUR',FR:'EUR',GR:'EUR',HR:'EUR',IE:'EUR',IT:'EUR',LT:'EUR',LU:'EUR',LV:'EUR',MT:'EUR',NL:'EUR',PT:'EUR',SI:'EUR',SK:'EUR'};
const SUPPORTED_CURRENCIES=new Set(Object.keys(FALLBACK_USD_RATES));
const DEFAULT_SITE_CONFIG={
  brandName:'Clip Downloader',
  tagline:'Fast, private video downloads for Windows.',
  heroTitle:'Save any clip in original quality, without the clutter.',
  heroSubtitle:'Paste a link from YouTube, Instagram, or TikTok and save crisp MP4 video or MP3 audio straight to your folders. Native Windows app with signed automatic updates.',
  releaseVersion:'v2.0.1',
  downloadUrl:'https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/Clip-Downloader_2.0.0_x64-setup.exe',
  downloadLabel:'Download for Windows',
  purchaseUrl:'',
  supportNote:'Windows 10 & 11 (64-bit) · Signed installer · Switch PCs anytime via in-app reset request',
  baseCurrency:'USD',
  plans:[
    {id:'starter',name:'30-Day Pass',tagline:'For short projects and occasional clip archiving.',price:7,days:30,maxDevices:1,popular:false,ctaLabel:'Get 30-Day Key',ctaUrl:'',features:['YouTube, Instagram, TikTok & playlist support','Original quality MP4 video and MP3 audio','1 Windows PC with in-app device reset requests','Automatic signed app updates']},
    {id:'pro',name:'Annual Pro',tagline:'Built for editors, creators, and daily workflows.',price:29,days:365,maxDevices:2,popular:true,ctaLabel:'Get Annual Pro',ctaUrl:'',features:['Full playlist downloads & custom file naming','5 saved download folder slots synced across PCs','2 Windows PCs with fast device transfer','Automatic signed app & engine updates']},
    {id:'lifetime',name:'Lifetime Studio',tagline:'Pay once and keep Clip Downloader permanently.',price:69,days:0,maxDevices:3,popular:false,ctaLabel:'Get Lifetime Key',ctaUrl:'',features:['Unlimited duration — never expires','3 Windows PCs with easy PC transfer','All future v2 desktop releases included','Priority support & device reset review']},
  ],
  updatedAt:null,
};
function rebaseRates(base,usdRates){
  const source=usdRates&&typeof usdRates==='object'?usdRates:FALLBACK_USD_RATES;
  const baseFactor=typeof source[base]==='number'&&source[base]>0?source[base]:(FALLBACK_USD_RATES[base]||1);
  const out={};
  for(const code of SUPPORTED_CURRENCIES){
    const val=typeof source[code]==='number'&&source[code]>0?source[code]:FALLBACK_USD_RATES[code];
    out[code]=Number((val/baseFactor).toFixed(6));
  }
  out[base]=1;
  return out;
}
function validateSiteConfig(input){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const brandName=typeof input.brandName==='string'?input.brandName.trim():DEFAULT_SITE_CONFIG.brandName;
  const tagline=typeof input.tagline==='string'?input.tagline.trim():'';
  const heroTitle=typeof input.heroTitle==='string'?input.heroTitle.trim():'';
  const heroSubtitle=typeof input.heroSubtitle==='string'?input.heroSubtitle.trim():'';
  const releaseVersion=typeof input.releaseVersion==='string'?input.releaseVersion.trim():'';
  const downloadUrl=typeof input.downloadUrl==='string'?input.downloadUrl.trim():'';
  const downloadLabel=typeof input.downloadLabel==='string'?input.downloadLabel.trim():'';
  const purchaseUrl=typeof input.purchaseUrl==='string'?input.purchaseUrl.trim():'';
  const supportNote=typeof input.supportNote==='string'?input.supportNote.trim():'';
  const baseCurrency=typeof input.baseCurrency==='string'?input.baseCurrency.trim().toUpperCase():'USD';
  if(!brandName||!safeShortText(brandName,60)||!safeShortText(tagline,140)||!heroTitle||!safeShortText(heroTitle,140)||!heroSubtitle||!safeShortText(heroSubtitle,360)||!safeShortText(releaseVersion,32)||!downloadLabel||!safeShortText(downloadLabel,50)||!safeShortText(supportNote,200))return null;
  if(!downloadUrl||!safeHref(downloadUrl)||!safeHref(purchaseUrl))return null;
  if(!SUPPORTED_CURRENCIES.has(baseCurrency))return null;
  if(!Array.isArray(input.plans)||input.plans.length<1||input.plans.length>6)return null;
  const plans=[];const seen=new Set();
  for(let i=0;i<input.plans.length;i++){
    const p=input.plans[i];
    if(!p||typeof p!=='object'||Array.isArray(p))return null;
    const rawId=typeof p.id==='string'&&/^[a-z0-9_-]{1,32}$/i.test(p.id.trim())?p.id.trim().toLowerCase():'plan-'+(i+1);
    const id=seen.has(rawId)?rawId+'-'+(i+1):rawId;seen.add(id);
    const name=typeof p.name==='string'?p.name.trim():'';
    const pTagline=typeof p.tagline==='string'?p.tagline.trim():'';
    const price=Number(p.price);
    const days=Number(p.days);
    const maxDevices=Number(p.maxDevices);
    const popular=!!p.popular;
    const ctaLabel=typeof p.ctaLabel==='string'?p.ctaLabel.trim():'Get License';
    const ctaUrl=typeof p.ctaUrl==='string'?p.ctaUrl.trim():'';
    if(!name||!safeShortText(name,60)||!safeShortText(pTagline,140)||!Number.isFinite(price)||price<0||price>100000||!Number.isInteger(days)||days<0||days>36500||!Number.isInteger(maxDevices)||maxDevices<1||maxDevices>10000||!ctaLabel||!safeShortText(ctaLabel,50)||!safeHref(ctaUrl))return null;
    const rawFeatures=Array.isArray(p.features)?p.features:[];
    const features=rawFeatures.map(f=>typeof f==='string'?f.trim():'').filter(Boolean).slice(0,8);
    if(!features.every(f=>safeShortText(f,140)))return null;
    plans.push({id,name,tagline:pTagline,price:Math.round(price*100)/100,days,maxDevices,popular,ctaLabel,ctaUrl,features});
  }
  return {brandName,tagline,heroTitle,heroSubtitle,releaseVersion,downloadUrl,downloadLabel,purchaseUrl,supportNote,baseCurrency,plans};
}
const PUBLIC_CORS={'access-control-allow-origin':'*','access-control-allow-methods':'GET, OPTIONS','access-control-allow-headers':'content-type'};
const publicJson=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...BASE_SEC_HEADERS,'content-type':'application/json; charset=utf-8','cache-control':'no-store',...PUBLIC_CORS}});

const ADMIN_FAVICON_SVG='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect width="64" height="64" rx="16" fill="#5941c1"/><g transform="translate(12 12) scale(1.6667)"><path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>';

async function recordWafStrike(env, clientIp, rule) {
  if (!clientIp || !env || !env.LICENSES) return;
  try {
    const ipHash = await digest(clientIp);
    const id = env.LICENSES.idFromName('clip-licensing-v1');
    const res = await env.LICENSES.get(id).fetch('https://internal/internal/waf-strike', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ipHash, rule }) });
    if (res.ok) {
      const info = await res.json();
      if (info && info.bannedUntil && info.bannedUntil > Date.now()) {
        wafBannedEdgeCache.set(clientIp, info.bannedUntil);
      }
    }
  } catch {}
}

export default {async fetch(request,env){
  const url=new URL(request.url); const route=url.pathname;
  const clientIp=(request.headers.get('cf-connecting-ip')||'').slice(0,64);
  if(!(await verifySafeLineOrigin(request,env,route))) return fail('Origin access requires SafeLine gateway.',403);
  if(await checkCrowdSecBlocked(clientIp,env)) return fail('Access denied by threat protection policy.',403);
  if(clientIp){
    const edgeBanUntil=wafBannedEdgeCache.get(clientIp)||0;
    if(edgeBanUntil>Date.now()){
      const retryAfter=Math.max(1,Math.ceil((edgeBanUntil-Date.now())/1000));
      return fail('Temporarily blocked after repeated security policy violations.',403,{'retry-after':String(retryAfter)});
    }
  }
  const preWafRule=inspectEdgeWaf(request,url,'',route);
  if(preWafRule){
    await recordWafStrike(env,clientIp,preWafRule);
    return fail('Request blocked by edge application firewall.',403);
  }
  const security={...BASE_SEC_HEADERS,'cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
  if(request.method==='GET'&&route==='/') return new Response(ADMIN_HTML,{headers:{...security,'content-type':'text/html; charset=utf-8'}});
  if(request.method==='GET'&&route==='/admin.js') return new Response(ADMIN_JS,{headers:{...security,'content-type':'application/javascript; charset=utf-8'}});
  if(request.method==='GET'&&route==='/admin.css') return new Response(ADMIN_CSS,{headers:{...security,'content-type':'text/css; charset=utf-8'}});
  if(request.method==='GET'&&(route==='/favicon.svg'||route==='/favicon.ico')) return new Response(ADMIN_FAVICON_SVG,{headers:{...BASE_SEC_HEADERS,'content-type':'image/svg+xml; charset=utf-8','cache-control':'public, max-age=86400'}});
  if(request.method==='GET'&&route==='/health') return json({service:'clip-licensing',ok:true});
  if(request.method==='OPTIONS'&&route==='/api/public/site') return new Response(null,{status:204,headers:{...BASE_SEC_HEADERS,...PUBLIC_CORS}});
  if(request.method==='GET'&&route==='/api/public/site'){
    const qCountry=(url.searchParams.get('country')||'').trim().toUpperCase();
    const cfCountry=((request.cf&&request.cf.country)||request.headers.get('cf-ipcountry')||'').trim().toUpperCase();
    const country=/^[A-Z]{2}$/.test(qCountry)?qCountry:(/^[A-Z]{2}$/.test(cfCountry)&&cfCountry!=='XX'&&cfCountry!=='T1'?cfCountry:'US');
    const detectedBy=/^[A-Z]{2}$/.test(qCountry)?'override':(/^[A-Z]{2}$/.test(cfCountry)&&cfCountry!=='XX'&&cfCountry!=='T1'?'ip':'default');
    const id=env.LICENSES.idFromName('clip-licensing-v1');
    const resp=await env.LICENSES.get(id).fetch('https://internal/api/public/site',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({country,detectedBy})});
    const payload=await resp.json();
    return publicJson(payload,resp.status);
  }
  if(route.startsWith('/api/reseller/')){
    const reqOrigin=request.headers.get('origin')||'';
    if(reqOrigin&&!isAllowedResellerOrigin(reqOrigin,url.origin,env)) return fail('Origin not allowed.',403);
    if(request.method==='OPTIONS') return withCors(new Response(null,{status:204,headers:BASE_SEC_HEADERS}),reqOrigin);
  }
  if(request.method!=='POST') return fail('Not found.',404);
  if(!['/api/validate','/api/session/heartbeat','/api/download-event','/api/preferences','/api/license-info','/api/reset-request','/api/referral/status','/api/referral/redeem','/api/referral/consume','/api/admin/login','/api/admin/logout','/api/admin/list','/api/admin/create','/api/admin/edit','/api/admin/edit-batch','/api/admin/regenerate-key','/api/admin/remove-device','/api/admin/resolve-reset','/api/admin/site-get','/api/admin/site-save','/api/admin/referrals-save','/api/admin/resellers-list','/api/admin/resellers-create','/api/admin/resellers-edit','/api/admin/resellers-rotate-key','/api/admin/reseller-points-save','/api/reseller/login','/api/reseller/dashboard','/api/reseller/create-license','/api/reseller/edit-license','/api/reseller/regenerate-key','/api/reseller/remove-device','/api/reseller/resolve-reset'].includes(route)) return fail('Not found.',404);
  const resellerOrigin=route.startsWith('/api/reseller/')?(request.headers.get('origin')||''):'';
  const respond=resp=>resellerOrigin?withCors(resp,resellerOrigin):resp;
  if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json')) return respond(fail('JSON required.',415));
  if(route.startsWith('/api/admin/')) {
    if(request.headers.get('origin')!==url.origin) return fail('Forbidden.',403);
    if(route!=='/api/admin/login'&&!await validSession(request,env.ADMIN_TOKEN)) return fail('Unauthorized.',401);
  }
  let resellerSession=null;
  if(route.startsWith('/api/reseller/')&&route!=='/api/reseller/login'){
    resellerSession=await parseResellerSession(request,env.ADMIN_TOKEN);
    if(!resellerSession) return respond(fail('Reseller session expired or invalid. Sign in with your reseller license key.',401));
  }
  let rawText; try{rawText=await readRawBody(request,route==='/api/admin/edit-batch'||route==='/api/admin/site-save'?65536:4096);}catch{return respond(fail('Invalid request.'));}
  const bodyWafRule=inspectEdgeWaf(request,url,rawText,route);
  if(bodyWafRule){
    await recordWafStrike(env,clientIp,bodyWafRule);
    return respond(fail('Request blocked by edge application firewall.',403));
  }
  let data; try{data=JSON.parse(rawText);}catch{return respond(fail('Invalid request.'));}
  if(!data||typeof data!=='object'||Array.isArray(data)) return respond(fail('Invalid request.'));
  if(route==='/api/admin/logout')return new Response(JSON.stringify({ok:true}),{headers:{...BASE_SEC_HEADERS,'content-type':'application/json; charset=utf-8','cache-control':'no-store','set-cookie':'clip_admin=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'}});
  if(route==='/api/admin/login'){
    if(typeof data.password!=='string'||data.password.length<1||data.password.length>256)return fail('Invalid credentials.',401);
    const id=env.LICENSES.idFromName('clip-licensing-v1');const ip=clientIp||'unknown';
    const result=await env.LICENSES.get(id).fetch('https://internal/api/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:data.password,ip:await digest(ip)})});
    if(!result.ok)return fail(result.status===429?'Too many attempts. Try again later.':'Invalid credentials.',result.status);
    const seconds=data.remember===true?REMEMBER_SECONDS:SESSION_SECONDS;
    const cookie=await newSession(env.ADMIN_TOKEN,seconds);return new Response(JSON.stringify({ok:true}),{headers:{...BASE_SEC_HEADERS,'content-type':'application/json; charset=utf-8','cache-control':'no-store','set-cookie':'clip_admin='+cookie+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds}});
  }
  if(route==='/api/reseller/login'){
    if(!validResellerKey(data.key)) return respond(fail('Enter a valid reseller license key starting with RS-.',401));
    const ip=request.headers.get('cf-connecting-ip')||'unknown';
    const id=env.LICENSES.idFromName('clip-licensing-v1');
    const result=await env.LICENSES.get(id).fetch('https://internal/api/reseller/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({hash:await digest(data.key.trim()),ip:'rsl:'+await digest(ip)})});
    const parsed=await result.json();
    if(!result.ok) return respond(json(parsed,result.status));
    const remember=data.remember===true;
    const session=await newResellerSession(env.ADMIN_TOKEN,parsed.reseller.id,parsed.reseller.keyVersion,remember?RESELLER_REMEMBER_SECONDS:RESELLER_SESSION_SECONDS);
    return respond(json({token:session.token,expiresAt:session.expiresAt,remember,reseller:parsed.reseller,pointsConfig:parsed.pointsConfig,site:parsed.site}));
  }
  if(route==='/api/validate'||route==='/api/session/heartbeat'||route==='/api/download-event'||route==='/api/preferences'||route==='/api/license-info'||route==='/api/reset-request'){
    if((route==='/api/validate'||route==='/api/session/heartbeat') && env.MIN_APP_VERSION && isAppVersionOutdated(data.appVersion, env.MIN_APP_VERSION)) {
      return json({status:'update_required',minVersion:String(env.MIN_APP_VERSION).trim(),message:`Clip Downloader v${String(env.MIN_APP_VERSION).trim()} or newer is required for security. Please update to continue.`,expiresAt:null}, 426);
    }
    if(!validKey(data.key)||!validDevice(data.deviceId)) return route==='/api/download-event'?fail('Invalid license key or device.',403):json({status:'invalid',message:'Invalid license key or device.',expiresAt:null});
    if((route==='/api/validate'||route==='/api/session/heartbeat') && data.nonce!==undefined && data.nonce!==null && !validNonce(data.nonce)) return fail('Invalid nonce.');
    if(route==='/api/session/heartbeat' && !validNonce(data.nonce)) return fail('Session heartbeat requires a valid nonce.');
    let downloadCount=1;
    if(route==='/api/download-event'){
      const rawCount=data.count===undefined||data.count===null?1:Number(data.count);
      if(!Number.isInteger(rawCount)||rawCount<1||rawCount>50) return fail('Invalid download count.',400);
      downloadCount=rawCount;
    }
    if(route==='/api/license-info' && data.ackResetId!==undefined && data.ackResetId!==null && (typeof data.ackResetId!=='string'||!/^R-[0-9a-f-]{36}$/.test(data.ackResetId))) return fail('Invalid request ID.');
    if(route==='/api/reset-request' && !safeReason(data.reason)) return fail('Please enter a reason between 5 and 500 characters.');
    if(route==='/api/preferences' && (!['read','write'].includes(data.action) || (data.action==='write' && (!Number.isInteger(data.revision)||data.revision<0||!Number.isInteger(data.quality)||data.quality<0||data.quality>2||!Array.isArray(data.names)||data.names.length!==5||!data.names.every(n=>typeof n==='string'&&n.trim().length>=1&&n.length<=40&&!/[\u0000-\u001f\u007f]/.test(n)))))) return fail('Invalid preferences.');
    const ip=(request.headers.get('cf-connecting-ip')||'').slice(0,64);data={hash:await digest(data.key.trim()),deviceId:data.deviceId,nonce:(route==='/api/validate'||route==='/api/session/heartbeat')&&validNonce(data.nonce)?data.nonce:null,ackResetId:route==='/api/license-info'&&typeof data.ackResetId==='string'?data.ackResetId:null,reason:route==='/api/reset-request'?data.reason.trim():null,count:route==='/api/download-event'?downloadCount:null,ip,ipHash:await digest(ip||'unknown'),action:data.action,revision:data.revision,quality:data.quality,names:data.names};
  } else if(route==='/api/referral/status'||route==='/api/referral/redeem'||route==='/api/referral/consume') {
    if(route==='/api/referral/consume' && env.MIN_APP_VERSION && isAppVersionOutdated(data.appVersion, env.MIN_APP_VERSION)) {
      return json({status:'update_required',minVersion:String(env.MIN_APP_VERSION).trim(),error:`Clip Downloader v${String(env.MIN_APP_VERSION).trim()} or newer is required for security. Please update to continue.`}, 426);
    }
    if(!validDevice(data.deviceId)) return fail('Invalid device identifier.',400);
    if(data.hardwareId!==undefined && data.hardwareId!==null && data.hardwareId!=='' && !validSha256Hex(data.hardwareId)) return fail('Invalid hardware identifier.',400);
    if(route==='/api/referral/redeem' && !validReferralCode(data.code)) return fail('Enter a valid referral code like REF-ABC123.',400);
    if(route==='/api/referral/consume' && data.nonce!==undefined && data.nonce!==null && !validNonce(data.nonce)) return fail('Invalid nonce.',400);
    if(route==='/api/referral/consume' && data.urlHash!==undefined && data.urlHash!==null && !validSha256Hex(data.urlHash)) return fail('Invalid media hash.',400);
    const ip=(request.headers.get('cf-connecting-ip')||'').slice(0,64);
    data={deviceId:data.deviceId,hardwareId:validSha256Hex(data.hardwareId)?data.hardwareId:'',code:route==='/api/referral/redeem'?data.code.trim().toUpperCase():null,nonce:route==='/api/referral/consume'&&validNonce(data.nonce)?data.nonce:null,urlHash:route==='/api/referral/consume'&&validSha256Hex(data.urlHash)?data.urlHash:null,ip,ipHash:await digest(ip||'unknown')};
  } else if(route==='/api/admin/create') {
    if(!Number.isInteger(data.maxDevices)||data.maxDevices<1||data.maxDevices>10000||!Number.isInteger(data.days)||data.days<0||data.days>36500||typeof data.label!=='string'||data.label.length>120) return fail('Enter a label, 1–10000 devices and 0–36500 days.');
    const key=randomKey(); data={hash:await digest(key),label:data.label.trim(),maxDevices:data.maxDevices,days:data.days,key};
  } else if(route==='/api/admin/edit') {
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)||typeof data.enabled!=='boolean'||!safeMessage(data.message)||!Number.isInteger(data.maxDevices)||data.maxDevices<1||data.maxDevices>10000||!Number.isInteger(data.days)||data.days<0||data.days>36500) return fail('Invalid license changes.');
  } else if(route==='/api/admin/edit-batch') {
    if(!Array.isArray(data.edits)||data.edits.length<1||data.edits.length>200) return fail('No valid license changes to save.');
    const seen=new Set();
    for(const item of data.edits){
      if(!item||typeof item!=='object'||Array.isArray(item)||typeof item.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(item.id)||seen.has(item.id)||typeof item.enabled!=='boolean'||!safeMessage(item.message)||!Number.isInteger(item.maxDevices)||item.maxDevices<1||item.maxDevices>10000||!Number.isInteger(item.days)||item.days<0||item.days>36500) return fail('Invalid license changes.');
      seen.add(item.id);
    }
    data={edits:data.edits.map(item=>({id:item.id,enabled:item.enabled,message:item.message,maxDevices:item.maxDevices,days:item.days}))};
  } else if(route==='/api/admin/regenerate-key'){
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)) return fail('Invalid license ID.');
    const key=randomKey(); data={id:data.id,hash:await digest(key),key,clearDevices:data.clearDevices===true};
  } else if(route==='/api/admin/remove-device'){
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)||!validDevice(data.deviceId)) return fail('Invalid device.');
  } else if(route==='/api/admin/resolve-reset'){
    const note=typeof data.note==='string'?data.note.trim():'';
    if(typeof data.requestId!=='string'||!/^R-[0-9a-f-]{36}$/.test(data.requestId)||!['approved','declined'].includes(data.decision)||!safeMessage(note)) return fail('Invalid reset decision.');
    data={requestId:data.requestId,decision:data.decision,note};
  } else if(route==='/api/admin/site-save'){
    const cleaned=validateSiteConfig(data.config||data);
    if(!cleaned) return fail('Please check your website fields, URLs, and pricing plan values.');
    data={config:cleaned};
  } else if(route==='/api/admin/referrals-save'){
    const cleaned=validateReferralConfig(data.config||data);
    if(!cleaned) return fail('Please enter valid referral reward numbers (0–100 clips, 1–1000 max referrals).');
    data={config:cleaned};
  } else if(route==='/api/admin/resellers-create'){
    const name=typeof data.name==='string'?data.name.trim():'';
    const contact=typeof data.contact==='string'?data.contact.trim():'';
    const rawPoints=data.pointsTotal!==undefined?data.pointsTotal:data.creditsTotal;
    const pointsTotal=Number(rawPoints), maxDaysPerKey=Number(data.maxDaysPerKey), maxDevicesPerKey=Number(data.maxDevicesPerKey), days=Number(data.days);
    const allowLifetime=!!data.allowLifetime;
    if(!name||!safeShortText(name,80)||!safeShortText(contact,120)||!Number.isInteger(pointsTotal)||pointsTotal<1||pointsTotal>1000000||!Number.isInteger(maxDaysPerKey)||maxDaysPerKey<1||maxDaysPerKey>36500||!Number.isInteger(maxDevicesPerKey)||maxDevicesPerKey<1||maxDevicesPerKey>1000||!Number.isInteger(days)||days<0||days>36500) return fail('Enter a reseller name, 1–1000000 points, 1–36500 max days/key, 1–1000 max devices/key, and 0–36500 reseller access days.');
    const key=randomResellerKey();
    data={hash:await digest(key),key,name,contact,creditsTotal:pointsTotal,maxDaysPerKey,allowLifetime,maxDevicesPerKey,days};
  } else if(route==='/api/admin/resellers-edit'){
    const name=typeof data.name==='string'?data.name.trim():'';
    const contact=typeof data.contact==='string'?data.contact.trim():'';
    const rawPoints=data.pointsTotal!==undefined?data.pointsTotal:data.creditsTotal;
    const pointsTotal=Number(rawPoints), maxDaysPerKey=Number(data.maxDaysPerKey), maxDevicesPerKey=Number(data.maxDevicesPerKey), days=Number(data.days);
    const allowLifetime=!!data.allowLifetime;
    const message=typeof data.message==='string'?data.message:'';
    if(!validResellerId(data.id)||!name||!safeShortText(name,80)||!safeShortText(contact,120)||typeof data.enabled!=='boolean'||!safeMessage(message)||!Number.isInteger(pointsTotal)||pointsTotal<0||pointsTotal>1000000||!Number.isInteger(maxDaysPerKey)||maxDaysPerKey<1||maxDaysPerKey>36500||!Number.isInteger(maxDevicesPerKey)||maxDevicesPerKey<1||maxDevicesPerKey>1000||!Number.isInteger(days)||days<0||days>36500) return fail('Invalid reseller settings.');
    data={id:data.id,name,contact,creditsTotal:pointsTotal,maxDaysPerKey,allowLifetime,maxDevicesPerKey,days,enabled:data.enabled,message};
  } else if(route==='/api/admin/resellers-rotate-key'){
    if(!validResellerId(data.id)) return fail('Invalid reseller ID.');
    const key=randomResellerKey();
    data={id:data.id,hash:await digest(key),key};
  } else if(route==='/api/admin/reseller-points-save'){
    const cleaned=validatePointsConfig(data.config||data);
    if(!cleaned) return fail('Enter valid point rates (1–100000 points per tier, 0–200% extra PC surcharge).');
    data={config:cleaned};
  } else if(route==='/api/reseller/dashboard'){
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion};
  } else if(route==='/api/reseller/create-license'){
    if(!Number.isInteger(data.maxDevices)||data.maxDevices<1||data.maxDevices>1000||!Number.isInteger(data.days)||data.days<0||data.days>36500||typeof data.label!=='string'||data.label.trim().length<1||data.label.trim().length>120||!safeShortText(data.label,120)) return respond(fail('Enter a customer label, valid device limit, and duration in days.'));
    const key=randomKey();
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion,hash:await digest(key),key,label:data.label.trim(),maxDevices:data.maxDevices,days:data.days};
  } else if(route==='/api/reseller/edit-license'){
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)||typeof data.enabled!=='boolean'||!safeMessage(data.message)||!Number.isInteger(data.maxDevices)||data.maxDevices<1||data.maxDevices>1000||!Number.isInteger(data.days)||data.days<0||data.days>36500) return respond(fail('Invalid customer license changes.'));
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion,id:data.id,enabled:data.enabled,message:data.message,maxDevices:data.maxDevices,days:data.days};
  } else if(route==='/api/reseller/regenerate-key'){
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)) return respond(fail('Invalid license ID.'));
    const key=randomKey();
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion,id:data.id,hash:await digest(key),key,clearDevices:data.clearDevices===true};
  } else if(route==='/api/reseller/remove-device'){
    if(typeof data.id!=='string'||!/^L-[0-9a-f-]{36}$/.test(data.id)||!validDevice(data.deviceId)) return respond(fail('Invalid device.'));
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion,id:data.id,deviceId:data.deviceId};
  } else if(route==='/api/reseller/resolve-reset'){
    const note=typeof data.note==='string'?data.note.trim():'';
    if(typeof data.requestId!=='string'||!/^R-[0-9a-f-]{36}$/.test(data.requestId)||!['approved','declined'].includes(data.decision)||!safeMessage(note)) return respond(fail('Invalid reset decision.'));
    data={resellerId:resellerSession.resellerId,keyVersion:resellerSession.keyVersion,requestId:data.requestId,decision:data.decision,note};
  }
  const id=env.LICENSES.idFromName('clip-licensing-v1');
  const upstream=await env.LICENSES.get(id).fetch('https://internal'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  return respond(upstream);
}};

export class LicenseStore {
  constructor(state,env){this.state=state;this.env=env;this.sql=state.storage.sql;this.sql.exec('CREATE TABLE IF NOT EXISTS licenses (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, max_devices INTEGER NOT NULL, days INTEGER NOT NULL, created_at TEXT NOT NULL, activated_at TEXT, expires_at TEXT, enabled INTEGER NOT NULL DEFAULT 1, message TEXT NOT NULL DEFAULT "", reseller_id TEXT, points_cost INTEGER NOT NULL DEFAULT 0, key_cipher TEXT NOT NULL DEFAULT "", download_count INTEGER NOT NULL DEFAULT 0, last_download_at TEXT)');try{this.sql.exec('ALTER TABLE licenses ADD COLUMN reseller_id TEXT');}catch{}try{this.sql.exec('ALTER TABLE licenses ADD COLUMN points_cost INTEGER NOT NULL DEFAULT 0');}catch{}try{this.sql.exec('ALTER TABLE licenses ADD COLUMN key_cipher TEXT NOT NULL DEFAULT ""');}catch{}try{this.sql.exec('ALTER TABLE licenses ADD COLUMN download_count INTEGER NOT NULL DEFAULT 0');}catch{}try{this.sql.exec('ALTER TABLE licenses ADD COLUMN last_download_at TEXT');}catch{}this.sql.exec('CREATE INDEX IF NOT EXISTS licenses_reseller_id ON licenses(reseller_id)');this.sql.exec('CREATE TABLE IF NOT EXISTS resellers (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT "", credits_total INTEGER NOT NULL DEFAULT 100, credits_used INTEGER NOT NULL DEFAULT 0, max_days_per_key INTEGER NOT NULL DEFAULT 365, allow_lifetime INTEGER NOT NULL DEFAULT 0, max_devices_per_key INTEGER NOT NULL DEFAULT 3, days INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, expires_at TEXT, enabled INTEGER NOT NULL DEFAULT 1, key_version INTEGER NOT NULL DEFAULT 1, message TEXT NOT NULL DEFAULT "", key_cipher TEXT NOT NULL DEFAULT "")');try{this.sql.exec('ALTER TABLE resellers ADD COLUMN key_cipher TEXT NOT NULL DEFAULT ""');}catch{}this.sql.exec('CREATE TABLE IF NOT EXISTS reseller_points_config (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS devices (license_id TEXT NOT NULL, device_id TEXT NOT NULL, last_ip TEXT NOT NULL, last_seen TEXT NOT NULL, PRIMARY KEY (license_id, device_id))');this.sql.exec('CREATE TABLE IF NOT EXISTS login_attempts (ip_hash TEXT PRIMARY KEY, attempts INTEGER NOT NULL, started INTEGER NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS validation_rates (ip_hash TEXT PRIMARY KEY, requests INTEGER NOT NULL, started INTEGER NOT NULL)');this.sql.exec('CREATE INDEX IF NOT EXISTS validation_rate_started ON validation_rates(started)');this.sql.exec('CREATE TABLE IF NOT EXISTS license_preferences (license_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, quality INTEGER NOT NULL, names TEXT NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS reset_requests (id TEXT PRIMARY KEY, license_id TEXT NOT NULL, device_id TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT "pending", admin_note TEXT NOT NULL DEFAULT "", created_at TEXT NOT NULL, resolved_at TEXT, notified INTEGER NOT NULL DEFAULT 0)');this.sql.exec('CREATE INDEX IF NOT EXISTS reset_requests_license_created ON reset_requests(license_id, created_at)');this.sql.exec('CREATE TABLE IF NOT EXISTS site_config (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS fx_cache (base TEXT PRIMARY KEY, rates TEXT NOT NULL, fetched_at INTEGER NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS referral_accounts (device_id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, referred_by TEXT, bonus_credits INTEGER NOT NULL DEFAULT 0, used_credits INTEGER NOT NULL DEFAULT 0, referrals_count INTEGER NOT NULL DEFAULT 0, ip_hash TEXT NOT NULL DEFAULT "", created_at TEXT NOT NULL, hardware_id TEXT NOT NULL DEFAULT "", starter_granted INTEGER NOT NULL DEFAULT -1)');try{this.sql.exec('ALTER TABLE referral_accounts ADD COLUMN hardware_id TEXT NOT NULL DEFAULT ""');}catch{}try{this.sql.exec('ALTER TABLE referral_accounts ADD COLUMN starter_granted INTEGER NOT NULL DEFAULT -1');}catch{}this.sql.exec('CREATE INDEX IF NOT EXISTS referral_accounts_hw ON referral_accounts(hardware_id)');this.sql.exec('CREATE INDEX IF NOT EXISTS referral_accounts_ip ON referral_accounts(ip_hash)');this.sql.exec('CREATE TABLE IF NOT EXISTS referral_claims (id TEXT PRIMARY KEY, referrer_device_id TEXT NOT NULL, referee_device_id TEXT NOT NULL UNIQUE, ip_hash TEXT NOT NULL, created_at TEXT NOT NULL, hardware_id TEXT NOT NULL DEFAULT "")');try{this.sql.exec('ALTER TABLE referral_claims ADD COLUMN hardware_id TEXT NOT NULL DEFAULT ""');}catch{}this.sql.exec('CREATE TABLE IF NOT EXISTS referral_nonces (nonce TEXT PRIMARY KEY, device_id TEXT NOT NULL, created_at INTEGER NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS referral_consume_log (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, hardware_id TEXT NOT NULL, ip_hash TEXT NOT NULL, url_hash TEXT NOT NULL, created_at INTEGER NOT NULL)');this.sql.exec('CREATE INDEX IF NOT EXISTS referral_consume_log_ip ON referral_consume_log(ip_hash, created_at)');this.sql.exec('CREATE TABLE IF NOT EXISTS referral_config (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL)');this.sql.exec('CREATE TABLE IF NOT EXISTS waf_strikes (ip_hash TEXT PRIMARY KEY, strikes INTEGER NOT NULL, window_started INTEGER NOT NULL, banned_until INTEGER NOT NULL DEFAULT 0)');}
  requireActiveReseller(resellerId,keyVersion,now){
    const row=[...this.sql.exec('SELECT * FROM resellers WHERE id=?',resellerId)][0];
    if(!row)return {error:fail('Reseller account not found.',401)};
    if(!row.enabled)return {error:fail(row.message||'This reseller license has been disabled.',401)};
    if(row.expires_at&&row.expires_at<=now)return {error:fail('This reseller license has expired.',401)};
    if(Number(row.key_version||1)!==Number(keyVersion))return {error:fail('Your reseller key was rotated. Please sign in with the new key.',401)};
    return {reseller:row};
  }
  loadPointsConfig(){
    const row=[...this.sql.exec('SELECT payload,updated_at FROM reseller_points_config WHERE id=1')][0];
    if(!row)return {...DEFAULT_POINTS_CONFIG};
    try{
      const parsed=validatePointsConfig(JSON.parse(row.payload));
      return parsed?{...parsed,updatedAt:row.updated_at}:{...DEFAULT_POINTS_CONFIG};
    }catch{return {...DEFAULT_POINTS_CONFIG};}
  }
  loadSiteConfig(){
    const row=[...this.sql.exec('SELECT payload,updated_at FROM site_config WHERE id=1')][0];
    if(!row)return {...DEFAULT_SITE_CONFIG};
    try{
      const parsed=validateSiteConfig(JSON.parse(row.payload));
      return parsed?{...parsed,updatedAt:row.updated_at}:{...DEFAULT_SITE_CONFIG};
    }catch{return {...DEFAULT_SITE_CONFIG};}
  }
  loadReferralConfig(){
    const row=[...this.sql.exec('SELECT payload,updated_at FROM referral_config WHERE id=1')][0];
    if(!row)return {...DEFAULT_REFERRAL_CONFIG};
    try{
      const parsed=validateReferralConfig(JSON.parse(row.payload));
      return parsed?{...parsed,updatedAt:row.updated_at}:{...DEFAULT_REFERRAL_CONFIG};
    }catch{return {...DEFAULT_REFERRAL_CONFIG};}
  }
  ensureReferralAccount(deviceId,ipHash,hardwareId,cfg,now){
    const existing=[...this.sql.exec('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE device_id=?',deviceId)][0];
    if(existing){
      if(hardwareId&&!existing.hardware_id){
        this.sql.exec('UPDATE referral_accounts SET hardware_id=? WHERE device_id=?',hardwareId,deviceId);
        existing.hardware_id=hardwareId;
      }
      return existing;
    }
    let starterEligible=true;
    if(hardwareId){
      const hwClaim=[...this.sql.exec('SELECT count(*) AS total FROM referral_accounts WHERE hardware_id=? AND starter_granted>0',hardwareId)][0];
      if(hwClaim&&hwClaim.total>=1) starterEligible=false;
    }
    if(starterEligible&&ipHash){
      const since30d=new Date(Date.now()-30*86400000).toISOString();
      const ipStarter=[...this.sql.exec('SELECT count(*) AS total FROM referral_accounts WHERE ip_hash=? AND starter_granted>0 AND created_at>=?',ipHash,since30d)][0];
      if(ipStarter&&ipStarter.total>=2) starterEligible=false;
    }
    const starterGranted=starterEligible?cfg.starterClips:0;
    let code=generateReferralCode();
    for(let attempt=0;attempt<8;attempt++){
      const taken=[...this.sql.exec('SELECT device_id FROM referral_accounts WHERE code=?',code)][0];
      if(!taken)break;
      code=generateReferralCode();
    }
    this.sql.exec('INSERT INTO referral_accounts (device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted) VALUES (?,?,null,0,0,0,?,?,?,?)',deviceId,code,ipHash||'',now,hardwareId||'',starterGranted);
    return {device_id:deviceId,code,referred_by:null,bonus_credits:0,used_credits:0,referrals_count:0,ip_hash:ipHash||'',created_at:now,hardware_id:hardwareId||'',starter_granted:starterGranted};
  }
  formatReferralStatus(account,cfg){
    const rawStarter=typeof account.starter_granted==='number'&&account.starter_granted>=0?Math.min(account.starter_granted,cfg.starterClips):cfg.starterClips;
    const maxBonus=cfg.maxReferralsPerAccount*cfg.referrerRewardClips+cfg.refereeRewardClips;
    const bonusCredits=Math.min(Math.max(0,Number(account.bonus_credits||0)),maxBonus);
    const usedCredits=Math.max(0,Number(account.used_credits||0));
    const totalEarned=rawStarter+bonusCredits;
    const remainingClips=Math.max(0,totalEarned-usedCredits);
    return {
      enabled:!!cfg.enabled,
      code:account.code,
      referredBy:account.referred_by||null,
      starterClips:rawStarter,
      bonusCredits,
      usedCredits,
      remainingClips,
      referralsCount:Number(account.referrals_count||0),
      referrerRewardClips:cfg.referrerRewardClips,
      refereeRewardClips:cfg.refereeRewardClips,
      maxReferralsPerAccount:cfg.maxReferralsPerAccount,
    };
  }
  async loadRates(baseCurrency){
    const nowMs=Date.now();
    const cached=[...this.sql.exec('SELECT rates,fetched_at FROM fx_cache WHERE base=?',baseCurrency)][0];
    if(cached&&nowMs-cached.fetched_at<6*3600*1000){
      try{return {rates:JSON.parse(cached.rates),source:'live-cached'};}catch{}
    }
    if(this.env&&this.env.DISABLE_LIVE_FX){
      return {rates:rebaseRates(baseCurrency,FALLBACK_USD_RATES),source:'fallback'};
    }
    try{
      const res=await fetch('https://open.er-api.com/v6/latest/'+encodeURIComponent(baseCurrency),{cf:{cacheTtl:21600}});
      if(res.ok){
        const body=await res.json();
        if(body&&body.result==='success'&&body.rates&&typeof body.rates==='object'){
          const filtered=rebaseRates(baseCurrency,body.rates);
          this.sql.exec('INSERT INTO fx_cache (base,rates,fetched_at) VALUES (?,?,?) ON CONFLICT(base) DO UPDATE SET rates=excluded.rates,fetched_at=excluded.fetched_at',baseCurrency,JSON.stringify(filtered),nowMs);
          return {rates:filtered,source:'live'};
        }
      }
    }catch{}
    return {rates:rebaseRates(baseCurrency,FALLBACK_USD_RATES),source:'fallback'};
  }
  async fetch(request){
    const route=new URL(request.url).pathname; const data=await request.json(); const sql=this.sql; const now=new Date().toISOString();
    if(route==='/internal/waf-strike'){
      const time=Date.now();
      sql.exec('DELETE FROM waf_strikes WHERE window_started<? AND banned_until<?',time-86400000,time);
      const row=[...sql.exec('SELECT strikes,window_started,banned_until FROM waf_strikes WHERE ip_hash=?',data.ipHash)][0];
      const inWindow=row&&time-row.window_started<600000;
      const nextStrikes=inWindow?(Number(row.strikes||0)+1):1;
      const nextWindow=inWindow?row.window_started:time;
      const bannedUntil=nextStrikes>=5?Math.max(Number(row?.banned_until||0),time+3600000):Number(row?.banned_until||0);
      sql.exec('INSERT INTO waf_strikes (ip_hash,strikes,window_started,banned_until) VALUES (?,?,?,?) ON CONFLICT(ip_hash) DO UPDATE SET strikes=excluded.strikes,window_started=excluded.window_started,banned_until=excluded.banned_until',data.ipHash,nextStrikes,nextWindow,bannedUntil);
      return json({strikes:nextStrikes,bannedUntil});
    }
    if(route==='/api/admin/login'){
      const match=await authenticated(data.password,this.env.ADMIN_TOKEN);const time=Date.now();
      const row=[...sql.exec('SELECT attempts,started FROM login_attempts WHERE ip_hash=?',data.ip)][0];
      if(row&&time-row.started<900000&&row.attempts>=5)return fail('Too many attempts.',429);
      if(!match){if(!row||time-row.started>=900000)sql.exec('INSERT INTO login_attempts (ip_hash,attempts,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET attempts=1,started=excluded.started',data.ip,time);else sql.exec('UPDATE login_attempts SET attempts=attempts+1 WHERE ip_hash=?',data.ip);return fail('Invalid credentials.',401);}
      sql.exec('DELETE FROM login_attempts WHERE ip_hash=?',data.ip);return json({ok:true});
    }
    if(route==='/api/preferences'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row || !row.enabled || (row.expires_at && row.expires_at<=now)) return fail('License is not active.',403);
      const device=[...sql.exec('SELECT device_id FROM devices WHERE license_id=? AND device_id=?',row.id,data.deviceId)][0];
      if(!device) return fail('Device is not registered.',403);
      const existing=[...sql.exec('SELECT revision,quality,names FROM license_preferences WHERE license_id=?',row.id)][0];
      if(data.action==='read') return json(existing ? {revision:existing.revision,quality:existing.quality,names:JSON.parse(existing.names)} : {revision:0,quality:null,names:null});
      const revision=existing?existing.revision:0;
      if(data.revision!==revision) return json({error:'Preferences changed on another device.',revision},409);
      const next=revision+1;
      sql.exec('INSERT INTO license_preferences (license_id,revision,quality,names) VALUES (?,?,?,?) ON CONFLICT(license_id) DO UPDATE SET revision=excluded.revision,quality=excluded.quality,names=excluded.names',row.id,next,data.quality,JSON.stringify(data.names.map(n=>n.trim())));
      return json({revision:next});
    }
    if(route==='/api/validate'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row) return json({status:'invalid',message:'License key not found.',expiresAt:null});
      if(!row.enabled) return json({status:'revoked',message:row.message||'This license has been disabled.',expiresAt:row.expires_at});
      if(row.expires_at && row.expires_at<=now) return json({status:'expired',message:'This license has expired.',expiresAt:row.expires_at});
      const old=[...sql.exec('SELECT device_id FROM devices WHERE license_id=? AND device_id=?',row.id,data.deviceId)][0];
      const count=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',row.id)][0].total;
      if(!old&&count>=row.max_devices) return json({status:'device_limit',message:'This license has reached its device limit.',expiresAt:row.expires_at});
      const expires=row.expires_at||(row.days===0?null:new Date(Date.now()+row.days*86400000).toISOString());
      const activatedAt=row.activated_at||now;
      if(!row.activated_at) sql.exec('UPDATE licenses SET activated_at=?,expires_at=? WHERE id=?',now,expires,row.id);
      sql.exec('INSERT INTO devices (license_id,device_id,last_ip,last_seen) VALUES (?,?,?,?) ON CONFLICT(license_id,device_id) DO UPDATE SET last_ip=excluded.last_ip,last_seen=excluded.last_seen',row.id,data.deviceId,data.ip,now);
      const activeDevices=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',row.id)][0].total;
      const latestReset=[...sql.exec('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests WHERE license_id=? ORDER BY created_at DESC LIMIT 1',row.id)][0];
      const response={status:'active',message:'License active.',expiresAt:expires,days:row.days,maxDevices:row.max_devices,activeDevices,activatedAt,resetRequest:formatResetRow(latestReset)};
      if(data.nonce&&this.env.LICENSE_SIGNING_PRIVATE_KEY){
        const proof=await signLicenseProof(this.env.LICENSE_SIGNING_PRIVATE_KEY,{nonce:data.nonce,deviceId:data.deviceId,expiresAt:expires});
        if(proof) response.proof=proof;
        const runtimePolicy=await signRuntimePolicy(this.env.LICENSE_SIGNING_PRIVATE_KEY,this.env,{nonce:data.nonce,deviceId:data.deviceId,mode:'licensed',ttlSecs:1200});
        if(runtimePolicy) response.runtimePolicy=runtimePolicy;
      }
      return json(response);
    }
    if(route==='/api/session/heartbeat'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row) return json({status:'invalid',message:'License key not found.',expiresAt:null},403);
      if(!row.enabled) return json({status:'revoked',message:row.message||'This license has been disabled.',expiresAt:row.expires_at},403);
      if(row.expires_at && row.expires_at<=now) return json({status:'expired',message:'This license has expired.',expiresAt:row.expires_at},403);
      const registered=[...sql.exec('SELECT device_id FROM devices WHERE license_id=? AND device_id=?',row.id,data.deviceId)][0];
      if(!registered) return json({status:'device_removed',message:'This device is no longer authorized for this license.',expiresAt:row.expires_at},403);
      sql.exec('INSERT INTO devices (license_id,device_id,last_ip,last_seen) VALUES (?,?,?,?) ON CONFLICT(license_id,device_id) DO UPDATE SET last_ip=excluded.last_ip,last_seen=excluded.last_seen',row.id,data.deviceId,data.ip,now);
      const response={status:'active',message:'Session lease renewed.',expiresAt:row.expires_at||null};
      if(data.nonce&&this.env.LICENSE_SIGNING_PRIVATE_KEY){
        const proof=await signLicenseProof(this.env.LICENSE_SIGNING_PRIVATE_KEY,{nonce:data.nonce,deviceId:data.deviceId,expiresAt:row.expires_at||null});
        if(proof) response.proof=proof;
        const runtimePolicy=await signRuntimePolicy(this.env.LICENSE_SIGNING_PRIVATE_KEY,this.env,{nonce:data.nonce,deviceId:data.deviceId,mode:'licensed',ttlSecs:1200});
        if(runtimePolicy) response.runtimePolicy=runtimePolicy;
      }
      return json(response);
    }
    if(route==='/api/download-event'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row || !row.enabled || (row.expires_at && row.expires_at<=now)) return fail('License is not active.',403);
      const device=[...sql.exec('SELECT device_id FROM devices WHERE license_id=? AND device_id=?',row.id,data.deviceId)][0];
      if(!device) return fail('Device is not registered.',403);
      const delta=Number.isInteger(data.count)&&data.count>=1&&data.count<=50?data.count:1;
      sql.exec('UPDATE licenses SET download_count=COALESCE(download_count,0)+?,last_download_at=? WHERE id=?',delta,now,row.id);
      sql.exec('INSERT INTO devices (license_id,device_id,last_ip,last_seen) VALUES (?,?,?,?) ON CONFLICT(license_id,device_id) DO UPDATE SET last_ip=excluded.last_ip,last_seen=excluded.last_seen',row.id,data.deviceId,data.ip,now);
      const nextCount=Number(row.download_count||0)+delta;
      return json({ok:true,downloadCount:nextCount,lastDownloadAt:now});
    }
    if(route==='/api/license-info'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row) return fail('License key not found.',404);
      if(!row.enabled) return fail(row.message||'This license has been disabled.',403);
      if(row.expires_at && row.expires_at<=now) return fail('This license has expired.',403);
      if(data.ackResetId){
        sql.exec('UPDATE reset_requests SET notified=1 WHERE id=? AND license_id=?',data.ackResetId,row.id);
      }
      const activeDevices=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',row.id)][0].total;
      const latestReset=[...sql.exec('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests WHERE license_id=? ORDER BY created_at DESC LIMIT 1',row.id)][0];
      return json({status:'active',days:row.days,maxDevices:row.max_devices,activeDevices,activatedAt:row.activated_at||null,expiresAt:row.expires_at||null,downloadCount:Number(row.download_count||0),lastDownloadAt:row.last_download_at||null,resetRequest:formatResetRow(latestReset)});
    }
    if(route==='/api/reset-request'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=120)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const row=[...sql.exec('SELECT * FROM licenses WHERE key_hash=?',data.hash)][0];
      if(!row) return fail('License key not found.',404);
      if(!row.enabled) return fail(row.message||'This license has been disabled.',403);
      if(row.expires_at && row.expires_at<=now) return fail('This license has expired.',403);
      const pending=[...sql.exec('SELECT id FROM reset_requests WHERE license_id=? AND status=?',row.id,'pending')][0];
      if(pending) return fail('You already have a pending device reset request. Please wait for approval.',409);
      const id='R-'+crypto.randomUUID();
      sql.exec('INSERT INTO reset_requests (id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified) VALUES (?,?,?,?,?,?,?,?,0)',id,row.id,data.deviceId,data.reason,'pending','',now,null);
      return json({ok:true,resetRequest:{id,status:'pending',reason:data.reason,adminNote:'',createdAt:now,resolvedAt:null,notified:false}});
    }
    if(route==='/api/admin/create'){
      const id='L-'+crypto.randomUUID();
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('INSERT INTO licenses (id,key_hash,label,max_devices,days,created_at,reseller_id,points_cost,key_cipher) VALUES (?,?,?,?,?,?,null,0,?)',id,data.hash,data.label,data.maxDevices,data.days,now,keyCipher);
      return json({id,key:data.key,createdAt:now});
    }
    if(route==='/api/admin/list'){
      const rawLicenses=[...sql.exec('SELECT id,label,max_devices,days,created_at,activated_at,expires_at,enabled,message,reseller_id,points_cost,COALESCE(download_count,0) AS download_count,last_download_at,key_cipher FROM licenses ORDER BY created_at DESC LIMIT 500')];
      const licenses=await Promise.all(rawLicenses.map(async({key_cipher,...rest})=>({...rest,download_count:Number(rest.download_count||0),last_download_at:rest.last_download_at||null,license_key:await decryptKeyFromVault(key_cipher,this.env.ADMIN_TOKEN)})));
      const devices=[...sql.exec('SELECT license_id,device_id,last_ip,last_seen FROM devices ORDER BY last_seen DESC LIMIT 10000')];
      const resetRequests=[...sql.exec('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests ORDER BY created_at DESC LIMIT 200')];
      const rawResellers=[...sql.exec('SELECT id,name,contact,credits_total,credits_used,max_days_per_key,allow_lifetime,max_devices_per_key,days,created_at,expires_at,enabled,key_version,message,key_cipher FROM resellers ORDER BY created_at DESC LIMIT 200')];
      const resellers=await Promise.all(rawResellers.map(async row=>formatResellerRow(row,await decryptKeyFromVault(row.key_cipher,this.env.ADMIN_TOKEN))));
      return json({licenses,devices,resetRequests,resellers,pointsConfig:this.loadPointsConfig()});
    }
    if(route==='/api/admin/edit'){
      const row=[...sql.exec('SELECT id,activated_at FROM licenses WHERE id=?',data.id)][0];if(!row)return fail('License not found.',404);
      const count=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',data.id)][0].total;
      if(data.maxDevices<count)return fail('Remove devices until the active count fits the new limit.');
      const expires=row.activated_at&&data.days?new Date(Date.parse(row.activated_at)+data.days*86400000).toISOString():null;
      sql.exec('UPDATE licenses SET max_devices=?,enabled=?,message=?,days=?,expires_at=? WHERE id=?',data.maxDevices,data.enabled?1:0,data.message,data.days,expires,data.id);return json({ok:true});
    }
    if(route==='/api/admin/edit-batch'){
      const prepared=[];
      for(const item of data.edits){
        const row=[...sql.exec('SELECT id,activated_at FROM licenses WHERE id=?',item.id)][0];
        if(!row)return fail('License not found: '+item.id,404);
        const count=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',item.id)][0].total;
        if(item.maxDevices<count)return fail('Remove devices on '+item.id+' until the active count fits the new limit.');
        const expires=row.activated_at&&item.days?new Date(Date.parse(row.activated_at)+item.days*86400000).toISOString():null;
        prepared.push({id:item.id,maxDevices:item.maxDevices,enabled:item.enabled?1:0,message:item.message,days:item.days,expires});
      }
      for(const item of prepared){
        sql.exec('UPDATE licenses SET max_devices=?,enabled=?,message=?,days=?,expires_at=? WHERE id=?',item.maxDevices,item.enabled,item.message,item.days,item.expires,item.id);
      }
      return json({ok:true,updated:prepared.length});
    }
    if(route==='/api/admin/regenerate-key'){
      const row=[...sql.exec('SELECT * FROM licenses WHERE id=?',data.id)][0];
      if(!row)return fail('License not found.',404);
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('UPDATE licenses SET key_hash=?,key_cipher=? WHERE id=?',data.hash,keyCipher,data.id);
      if(data.clearDevices===true){
        sql.exec('DELETE FROM devices WHERE license_id=?',data.id);
      }
      const deviceCount=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',data.id)][0].total;
      return json({ok:true,id:row.id,key:data.key,label:row.label,days:row.days,maxDevices:row.max_devices,enabled:!!row.enabled,message:row.message||'',activatedAt:row.activated_at||null,expiresAt:row.expires_at||null,deviceCount,devicesCleared:data.clearDevices===true});
    }
    if(route==='/api/admin/remove-device'){sql.exec('DELETE FROM devices WHERE license_id=? AND device_id=?',data.id,data.deviceId);return json({ok:true});}
    if(route==='/api/admin/resolve-reset'){
      const reqRow=[...sql.exec('SELECT id,license_id,status FROM reset_requests WHERE id=?',data.requestId)][0];
      if(!reqRow)return fail('Reset request not found.',404);
      if(reqRow.status!=='pending')return fail('This reset request has already been resolved.',409);
      if(data.decision==='approved'){
        sql.exec('DELETE FROM devices WHERE license_id=?',reqRow.license_id);
      }
      sql.exec('UPDATE reset_requests SET status=?,admin_note=?,resolved_at=?,notified=0 WHERE id=?',data.decision,data.note,now,data.requestId);
      return json({ok:true,status:data.decision});
    }
    if(route==='/api/referral/status'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=60)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const cfg=this.loadReferralConfig();
      const account=this.ensureReferralAccount(data.deviceId,data.ip?data.ipHash:'',data.hardwareId||'',cfg,now);
      return json(this.formatReferralStatus(account,cfg));
    }
    if(route==='/api/referral/redeem'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=15)return fail('Too many requests. Try again later.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const cfg=this.loadReferralConfig();
      if(!cfg.enabled)return fail('The referral program is currently paused.',403);
      const referrer=[...sql.exec('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE code=?',data.code)][0];
      if(!referrer)return fail('Referral code not found. Check the code and try again.',404);
      if(referrer.device_id===data.deviceId)return fail('You cannot redeem your own referral code.',400);
      if(data.ip&&referrer.ip_hash&&referrer.ip_hash===data.ipHash)return fail('Referral codes cannot be claimed from the same network as the inviter.',403);
      if(data.hardwareId&&referrer.hardware_id&&referrer.hardware_id===data.hardwareId)return fail('Referral codes cannot be claimed on the same computer as the inviter.',403);
      if(data.hardwareId){
        const hwClaims=[...sql.exec('SELECT count(*) AS total FROM referral_claims WHERE hardware_id=?',data.hardwareId)][0];
        if(hwClaims&&hwClaims.total>=1)return fail('This computer has already claimed a referral code.',409);
      }
      const referee=this.ensureReferralAccount(data.deviceId,data.ip?data.ipHash:'',data.hardwareId||'',cfg,now);
      if(referee.referred_by)return fail('This device has already claimed a referral code.',409);
      if(referrer.referred_by&&referrer.referred_by===referee.code)return fail('Mutual referral loops are not allowed.',403);
      if(Number(referrer.referrals_count||0)>=cfg.maxReferralsPerAccount)return fail('That referral code has reached its invite limit.',409);
      const sinceIso=new Date(Date.now()-86400000).toISOString();
      const referrerDaily=[...sql.exec('SELECT count(*) AS total FROM referral_claims WHERE referrer_device_id=? AND created_at>=?',referrer.device_id,sinceIso)][0];
      if(referrerDaily&&referrerDaily.total>=10)return fail('That referral code has reached its daily invite limit. Try again tomorrow.',429);
      if(data.ip){
        const ipClaims=[...sql.exec('SELECT count(*) AS total FROM referral_claims WHERE ip_hash=? AND created_at>=?',data.ipHash,sinceIso)][0];
        if(ipClaims&&ipClaims.total>=3)return fail('Too many referral redemptions from this network today.',429);
      }
      const claimId='RC-'+crypto.randomUUID();
      sql.exec('INSERT INTO referral_claims (id,referrer_device_id,referee_device_id,ip_hash,created_at,hardware_id) VALUES (?,?,?,?,?,?)',claimId,referrer.device_id,referee.device_id,data.ip?data.ipHash:'',now,data.hardwareId||'');
      sql.exec('UPDATE referral_accounts SET bonus_credits=bonus_credits+?,referrals_count=referrals_count+1 WHERE device_id=?',cfg.referrerRewardClips,referrer.device_id);
      sql.exec('UPDATE referral_accounts SET bonus_credits=bonus_credits+?,referred_by=? WHERE device_id=?',cfg.refereeRewardClips,referrer.code,referee.device_id);
      const updated=[...sql.exec('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE device_id=?',referee.device_id)][0];
      return json({ok:true,awarded:cfg.refereeRewardClips,status:this.formatReferralStatus(updated,cfg)});
    }
    if(route==='/api/referral/consume'){
      const time=Date.now();sql.exec('DELETE FROM validation_rates WHERE started<?',time-86400000);
      const rate=[...sql.exec('SELECT requests,started FROM validation_rates WHERE ip_hash=?',data.ipHash)][0];
      if(rate&&time-rate.started<60000&&rate.requests>=20)return fail('Too many free download requests. Please slow down and try again.',429);
      if(!rate||time-rate.started>=60000)sql.exec('INSERT INTO validation_rates (ip_hash,requests,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET requests=1,started=excluded.started',data.ipHash,time);else sql.exec('UPDATE validation_rates SET requests=requests+1 WHERE ip_hash=?',data.ipHash);
      const cfg=this.loadReferralConfig();
      if(!cfg.enabled)return fail('Free referral downloads are currently disabled. Activate a license key to continue.',403);
      sql.exec('DELETE FROM referral_nonces WHERE created_at<?',time-600000);
      if(data.nonce){
        const seen=[...sql.exec('SELECT nonce FROM referral_nonces WHERE nonce=?',data.nonce)][0];
        if(seen)return fail('Download permit nonce has already been used.',409);
      }
      sql.exec('DELETE FROM referral_consume_log WHERE created_at<?',time-86400000);
      if(data.ip){
        const ipConsumes=[...sql.exec('SELECT count(*) AS total FROM referral_consume_log WHERE ip_hash=? AND created_at>=?',data.ipHash,time-86400000)][0];
        if(ipConsumes&&ipConsumes.total>=25)return fail('Daily free clip download limit reached for this network. Activate a license key for unlimited downloads.',429);
      }
      const account=this.ensureReferralAccount(data.deviceId,data.ip?data.ipHash:'',data.hardwareId||'',cfg,now);
      const currentStatus=this.formatReferralStatus(account,cfg);
      if(currentStatus.remainingClips<=0)return fail('You have 0 free clip credits left. Share your referral code to earn more or activate a license key.',403);
      const expectedNextUsed=currentStatus.usedCredits+1;
      const totalAllowed=currentStatus.starterClips+currentStatus.bonusCredits;
      sql.exec('UPDATE referral_accounts SET used_credits=used_credits+1 WHERE device_id=? AND used_credits=? AND used_credits<?',account.device_id,currentStatus.usedCredits,totalAllowed);
      const updated=[...sql.exec('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE device_id=?',account.device_id)][0];
      if(!updated||Number(updated.used_credits)!==expectedNextUsed){
        return fail('Free clip credit was already spent by another request. Refresh your balance and try again.',409);
      }
      if(data.nonce){
        sql.exec('INSERT INTO referral_nonces (nonce,device_id,created_at) VALUES (?,?,?)',data.nonce,account.device_id,time);
      }
      sql.exec('INSERT INTO referral_consume_log (id,device_id,hardware_id,ip_hash,url_hash,created_at) VALUES (?,?,?,?,?,?)','RL-'+crypto.randomUUID(),account.device_id,data.hardwareId||account.hardware_id||'',data.ip?data.ipHash:'',data.urlHash||'',time);
      const nextStatus=this.formatReferralStatus(updated,cfg);
      const response={ok:true,status:nextStatus};
      if(data.nonce&&this.env.LICENSE_SIGNING_PRIVATE_KEY){
        const permit=await signReferralPermit(this.env.LICENSE_SIGNING_PRIVATE_KEY,{nonce:data.nonce,deviceId:data.deviceId,remainingClips:nextStatus.remainingClips,urlHash:data.urlHash});
        if(permit)response.permit=permit;
        const runtimePolicy=await signRuntimePolicy(this.env.LICENSE_SIGNING_PRIVATE_KEY,this.env,{nonce:data.nonce,deviceId:data.deviceId,mode:'referral',ttlSecs:90});
        if(runtimePolicy)response.runtimePolicy=runtimePolicy;
      }
      return json(response);
    }
    if(route==='/api/admin/site-get'){
      const accounts=[...sql.exec('SELECT code,bonus_credits,used_credits,referrals_count FROM referral_accounts ORDER BY referrals_count DESC LIMIT 500')];
      const totalClaims=accounts.reduce((sum,a)=>sum+Number(a.referrals_count||0),0);
      const totalUsed=accounts.reduce((sum,a)=>sum+Number(a.used_credits||0),0);
      const totalBonusAwarded=accounts.reduce((sum,a)=>sum+Number(a.bonus_credits||0),0);
      return json({
        config:this.loadSiteConfig(),
        currencies:[...SUPPORTED_CURRENCIES],
        referralConfig:this.loadReferralConfig(),
        referralSummary:{totalAccounts:accounts.length,totalClaims,totalBonusAwarded,totalUsed},
      });
    }
    if(route==='/api/admin/site-save'){
      const payload=JSON.stringify(data.config);
      sql.exec('INSERT INTO site_config (id,payload,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',payload,now);
      return json({ok:true,config:{...data.config,updatedAt:now}});
    }
    if(route==='/api/admin/referrals-save'){
      const payload=JSON.stringify(data.config);
      sql.exec('INSERT INTO referral_config (id,payload,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',payload,now);
      return json({ok:true,referralConfig:{...data.config,updatedAt:now}});
    }
    if(route==='/api/admin/resellers-list'){
      const rawResellers=[...sql.exec('SELECT id,name,contact,credits_total,credits_used,max_days_per_key,allow_lifetime,max_devices_per_key,days,created_at,expires_at,enabled,key_version,message,key_cipher FROM resellers ORDER BY created_at DESC LIMIT 200')];
      const resellers=await Promise.all(rawResellers.map(async row=>formatResellerRow(row,await decryptKeyFromVault(row.key_cipher,this.env.ADMIN_TOKEN))));
      return json({resellers,pointsConfig:this.loadPointsConfig()});
    }
    if(route==='/api/admin/reseller-points-save'){
      const payload=JSON.stringify(data.config);
      sql.exec('INSERT INTO reseller_points_config (id,payload,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',payload,now);
      return json({ok:true,pointsConfig:{...data.config,updatedAt:now}});
    }
    if(route==='/api/admin/resellers-create'){
      const id='RSL-'+crypto.randomUUID();
      const expiresAt=data.days>0?new Date(Date.now()+data.days*86400000).toISOString():null;
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('INSERT INTO resellers (id,key_hash,name,contact,credits_total,credits_used,max_days_per_key,allow_lifetime,max_devices_per_key,days,created_at,expires_at,enabled,key_version,message,key_cipher) VALUES (?,?,?,?,?,0,?,?,?,?,?,?,1,1,"",?)',id,data.hash,data.name,data.contact,data.creditsTotal,data.maxDaysPerKey,data.allowLifetime?1:0,data.maxDevicesPerKey,data.days,now,expiresAt,keyCipher);
      const created=[...sql.exec('SELECT * FROM resellers WHERE id=?',id)][0];
      return json({id,key:data.key,reseller:formatResellerRow(created,data.key)});
    }
    if(route==='/api/admin/resellers-edit'){
      const row=[...sql.exec('SELECT * FROM resellers WHERE id=?',data.id)][0];
      if(!row)return fail('Reseller not found.',404);
      if(data.creditsTotal<Number(row.credits_used||0))return fail('Total points cannot be lower than points already spent ('+row.credits_used+').',400);
      const expiresAt=data.days>0?new Date(Date.parse(row.created_at)+data.days*86400000).toISOString():null;
      sql.exec('UPDATE resellers SET name=?,contact=?,credits_total=?,max_days_per_key=?,allow_lifetime=?,max_devices_per_key=?,days=?,expires_at=?,enabled=?,message=? WHERE id=?',data.name,data.contact,data.creditsTotal,data.maxDaysPerKey,data.allowLifetime?1:0,data.maxDevicesPerKey,data.days,expiresAt,data.enabled?1:0,data.message,data.id);
      const updated=[...sql.exec('SELECT * FROM resellers WHERE id=?',data.id)][0];
      return json({ok:true,reseller:formatResellerRow(updated,await decryptKeyFromVault(updated.key_cipher,this.env.ADMIN_TOKEN))});
    }
    if(route==='/api/admin/resellers-rotate-key'){
      const row=[...sql.exec('SELECT * FROM resellers WHERE id=?',data.id)][0];
      if(!row)return fail('Reseller not found.',404);
      const nextVersion=Number(row.key_version||1)+1;
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('UPDATE resellers SET key_hash=?,key_version=?,key_cipher=? WHERE id=?',data.hash,nextVersion,keyCipher,data.id);
      const ptsTotal=Number(row.credits_total||0), ptsUsed=Number(row.credits_used||0);
      return json({ok:true,id:data.id,key:data.key,name:row.name,keyVersion:nextVersion,days:Number(row.days||0),expiresAt:row.expires_at||null,pointsTotal:ptsTotal,pointsUsed:ptsUsed,pointsRemaining:Math.max(0,ptsTotal-ptsUsed),maxDaysPerKey:Number(row.max_days_per_key||365),allowLifetime:!!row.allow_lifetime,maxDevicesPerKey:Number(row.max_devices_per_key||3),enabled:!!row.enabled});
    }
    if(route==='/api/reseller/login'){
      const time=Date.now();
      const attemptRow=[...sql.exec('SELECT attempts,started FROM login_attempts WHERE ip_hash=?',data.ip)][0];
      if(attemptRow&&time-attemptRow.started<900000&&attemptRow.attempts>=5)return fail('Too many sign-in attempts. Try again later.',429);
      const row=[...sql.exec('SELECT * FROM resellers WHERE key_hash=?',data.hash)][0];
      if(!row){
        if(!attemptRow||time-attemptRow.started>=900000)sql.exec('INSERT INTO login_attempts (ip_hash,attempts,started) VALUES (?,1,?) ON CONFLICT(ip_hash) DO UPDATE SET attempts=1,started=excluded.started',data.ip,time);
        else sql.exec('UPDATE login_attempts SET attempts=attempts+1 WHERE ip_hash=?',data.ip);
        return fail('Invalid reseller license key.',401);
      }
      sql.exec('DELETE FROM login_attempts WHERE ip_hash=?',data.ip);
      if(!row.enabled)return fail(row.message||'This reseller license has been disabled.',403);
      if(row.expires_at&&row.expires_at<=now)return fail('This reseller license has expired.',403);
      const site=this.loadSiteConfig();
      return json({reseller:formatResellerRow(row),pointsConfig:this.loadPointsConfig(),site:{brandName:site.brandName,releaseVersion:site.releaseVersion,downloadUrl:site.downloadUrl}});
    }
    if(route==='/api/reseller/dashboard'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const rawLicenses=[...sql.exec('SELECT id,label,max_devices,days,created_at,activated_at,expires_at,enabled,message,reseller_id,points_cost,COALESCE(download_count,0) AS download_count,last_download_at,key_cipher FROM licenses WHERE reseller_id=? ORDER BY created_at DESC LIMIT 500',data.resellerId)];
      const licenses=await Promise.all(rawLicenses.map(async({key_cipher,...rest})=>({...rest,download_count:Number(rest.download_count||0),last_download_at:rest.last_download_at||null,license_key:await decryptKeyFromVault(key_cipher,this.env.ADMIN_TOKEN)})));
      const ownedIds=new Set(licenses.map(x=>x.id));
      const allDevices=[...sql.exec('SELECT license_id,device_id,last_ip,last_seen FROM devices ORDER BY last_seen DESC LIMIT 10000')];
      const devices=allDevices.filter(d=>ownedIds.has(d.license_id));
      const allResets=[...sql.exec('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests ORDER BY created_at DESC LIMIT 200')];
      const resetRequests=allResets.filter(r=>ownedIds.has(r.license_id));
      const site=this.loadSiteConfig();
      return json({reseller:formatResellerRow(check.reseller),pointsConfig:this.loadPointsConfig(),licenses,devices,resetRequests,site:{brandName:site.brandName,releaseVersion:site.releaseVersion,downloadUrl:site.downloadUrl}});
    }
    if(route==='/api/reseller/create-license'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const rsl=check.reseller;
      if(data.maxDevices>Number(rsl.max_devices_per_key||3))return fail('Device limit exceeds your reseller maximum of '+rsl.max_devices_per_key+' devices per key.',400);
      if(data.days===0&&!rsl.allow_lifetime)return fail('Lifetime keys are not enabled for this reseller license.',403);
      if(data.days>0&&data.days>Number(rsl.max_days_per_key||365))return fail('Duration exceeds your reseller maximum of '+rsl.max_days_per_key+' days per key.',400);
      const pointsCfg=this.loadPointsConfig();
      const pricing=calculateLicensePoints(data.days,data.maxDevices,pointsCfg);
      const pointsRemaining=Math.max(0,Number(rsl.credits_total||0)-Number(rsl.credits_used||0));
      if(pointsRemaining<pricing.totalPoints)return fail('Insufficient points. This license requires '+pricing.totalPoints+' points, and you have '+pointsRemaining+' remaining.',403);
      const id='L-'+crypto.randomUUID();
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('INSERT INTO licenses (id,key_hash,label,max_devices,days,created_at,reseller_id,points_cost,key_cipher) VALUES (?,?,?,?,?,?,?,?,?)',id,data.hash,data.label,data.maxDevices,data.days,now,rsl.id,pricing.totalPoints,keyCipher);
      sql.exec('UPDATE resellers SET credits_used=credits_used+? WHERE id=?',pricing.totalPoints,rsl.id);
      const updated=[...sql.exec('SELECT * FROM resellers WHERE id=?',rsl.id)][0];
      return json({id,key:data.key,createdAt:now,pointsCharged:pricing.totalPoints,reseller:formatResellerRow(updated)});
    }
    if(route==='/api/reseller/edit-license'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const rsl=check.reseller;
      const row=[...sql.exec('SELECT id,activated_at,reseller_id,days,max_devices,points_cost FROM licenses WHERE id=?',data.id)][0];
      if(!row||row.reseller_id!==rsl.id)return fail('Customer license not found.',404);
      if(data.maxDevices>Number(rsl.max_devices_per_key||3))return fail('Device limit exceeds your reseller maximum of '+rsl.max_devices_per_key+' devices.',400);
      if(data.days===0&&!rsl.allow_lifetime)return fail('Lifetime duration is not enabled for this reseller license.',403);
      if(data.days>0&&data.days>Number(rsl.max_days_per_key||365))return fail('Duration exceeds your reseller maximum of '+rsl.max_days_per_key+' days.',400);
      const count=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',data.id)][0].total;
      if(data.maxDevices<count)return fail('Remove active devices before lowering the device limit.');
      const pointsCfg=this.loadPointsConfig();
      const prevPaid=Math.max(Number(row.points_cost||0),calculateLicensePoints(Number(row.days||0),Number(row.max_devices||1),pointsCfg).totalPoints);
      const nextCost=calculateLicensePoints(data.days,data.maxDevices,pointsCfg).totalPoints;
      const upgradeDelta=Math.max(0,nextCost-prevPaid);
      if(upgradeDelta>0){
        const pointsRemaining=Math.max(0,Number(rsl.credits_total||0)-Number(rsl.credits_used||0));
        if(pointsRemaining<upgradeDelta)return fail('Insufficient points for this upgrade. Requires '+upgradeDelta+' additional points ('+pointsRemaining+' remaining).',403);
        sql.exec('UPDATE resellers SET credits_used=credits_used+? WHERE id=?',upgradeDelta,rsl.id);
      }
      const nextStoredCost=Math.max(prevPaid,nextCost);
      const expires=row.activated_at&&data.days?new Date(Date.parse(row.activated_at)+data.days*86400000).toISOString():null;
      sql.exec('UPDATE licenses SET max_devices=?,enabled=?,message=?,days=?,expires_at=?,points_cost=? WHERE id=?',data.maxDevices,data.enabled?1:0,data.message,data.days,expires,nextStoredCost,data.id);
      const updatedReseller=[...sql.exec('SELECT * FROM resellers WHERE id=?',rsl.id)][0];
      return json({ok:true,pointsCharged:upgradeDelta,pointsCost:nextStoredCost,reseller:formatResellerRow(updatedReseller)});
    }
    if(route==='/api/reseller/regenerate-key'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const row=[...sql.exec('SELECT * FROM licenses WHERE id=?',data.id)][0];
      if(!row||row.reseller_id!==check.reseller.id)return fail('Customer license not found.',404);
      const keyCipher=await encryptKeyForVault(data.key,this.env.ADMIN_TOKEN);
      sql.exec('UPDATE licenses SET key_hash=?,key_cipher=? WHERE id=?',data.hash,keyCipher,data.id);
      if(data.clearDevices===true){
        sql.exec('DELETE FROM devices WHERE license_id=?',data.id);
      }
      const deviceCount=[...sql.exec('SELECT count(*) AS total FROM devices WHERE license_id=?',data.id)][0].total;
      return json({ok:true,id:row.id,key:data.key,label:row.label,days:row.days,maxDevices:row.max_devices,enabled:!!row.enabled,message:row.message||'',activatedAt:row.activated_at||null,expiresAt:row.expires_at||null,deviceCount,devicesCleared:data.clearDevices===true});
    }
    if(route==='/api/reseller/remove-device'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const row=[...sql.exec('SELECT id,activated_at,reseller_id FROM licenses WHERE id=?',data.id)][0];
      if(!row||row.reseller_id!==data.resellerId)return fail('Customer license not found.',404);
      sql.exec('DELETE FROM devices WHERE license_id=? AND device_id=?',data.id,data.deviceId);
      return json({ok:true});
    }
    if(route==='/api/reseller/resolve-reset'){
      const check=this.requireActiveReseller(data.resellerId,data.keyVersion,now);
      if(check.error)return check.error;
      const reqRow=[...sql.exec('SELECT id,license_id,status FROM reset_requests WHERE id=?',data.requestId)][0];
      if(!reqRow)return fail('Reset request not found.',404);
      const licRow=[...sql.exec('SELECT id,activated_at,reseller_id FROM licenses WHERE id=?',reqRow.license_id)][0];
      if(!licRow||licRow.reseller_id!==data.resellerId)return fail('Reset request not found.',404);
      if(reqRow.status!=='pending')return fail('This reset request has already been resolved.',409);
      if(data.decision==='approved'){
        sql.exec('DELETE FROM devices WHERE license_id=?',reqRow.license_id);
      }
      sql.exec('UPDATE reset_requests SET status=?,admin_note=?,resolved_at=?,notified=0 WHERE id=?',data.decision,data.note,now,data.requestId);
      return json({ok:true,status:data.decision});
    }
    if(route==='/api/public/site'){
      const config=this.loadSiteConfig();
      const referral=this.loadReferralConfig();
      const country=typeof data.country==='string'&&/^[A-Z]{2}$/.test(data.country)?data.country:'US';
      const currency=COUNTRY_TO_CURRENCY[country]||config.baseCurrency||'USD';
      const fx=await this.loadRates(config.baseCurrency);
      const rate=fx.rates[currency]||1;
      return json({config,referral:{enabled:referral.enabled,starterClips:referral.starterClips,referrerRewardClips:referral.referrerRewardClips,refereeRewardClips:referral.refereeRewardClips},visitor:{country,currency,rate,rateSource:fx.source,detectedBy:data.detectedBy||'default',rates:fx.rates}});
    }
    return fail('Not found.',404);
  }
}

const ADMIN_HTML="<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<meta name=\"color-scheme\" content=\"dark\">\n  <title>Licenses · Clip Downloader</title>\n  <link rel=\"icon\" type=\"image/svg+xml\" href=\"/favicon.svg\">\n  <link rel=\"stylesheet\" href=\"/admin.css\">\n  <script src=\"/admin.js\" defer></script>\n</head>\n<body>\n  <header class=\"topbar\"><a class=\"brand\" href=\"/\" aria-label=\"Clip Downloader license manager\"><span class=\"brand-mark\" aria-hidden=\"true\"><svg viewBox=\"0 0 24 24\" fill=\"none\"><path d=\"M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg></span><span>Clip Downloader<small>License manager</small></span></a><button class=\"button quiet\" id=\"logout\" type=\"button\" hidden>Sign out</button></header>\n  <main>\n    <div id=\"loading\" class=\"loading\" role=\"status\">Checking your session…</div>\n    <section id=\"signin-view\" class=\"signin-view\" hidden aria-labelledby=\"signin-title\">\n      <div class=\"signin-copy\"><h1 id=\"signin-title\">Welcome back</h1><p>Sign in to create keys, review devices, and manage access to Clip Downloader.</p></div>\n      <form id=\"login\" class=\"login-form\">\n        <label for=\"token\">Administrator password</label>\n        <div class=\"password-field\"><input id=\"token\" type=\"password\" autocomplete=\"current-password\" required autofocus><button id=\"toggle-password\" class=\"password-toggle\" type=\"button\" aria-label=\"Show password\" aria-pressed=\"false\">Show</button></div>\n        <label class=\"remember\"><input id=\"remember\" type=\"checkbox\" name=\"remember\" checked><span><strong>Keep me signed in for 30 days</strong><small>Uncheck this on a shared device.</small></span></label>\n        <button class=\"button primary wide\" id=\"sign-in\" type=\"submit\">Sign in</button>\n        <p class=\"help\">Your administrator password is stored on the computer used to set up the license service.</p>\n      </form>\n    </section>\n    <section id=\"manage\" hidden aria-labelledby=\"dashboard-title\">\n      <div class=\"page-heading\">\n        <div><h1 id=\"dashboard-title\">License overview</h1><p>Create customer keys, issue separate reseller licenses, review resets, and sync pricing.</p></div>\n        <div class=\"heading-actions\">\n          <div class=\"view-tabs\" role=\"tablist\" aria-label=\"Admin sections\">\n            <button id=\"tab-licenses\" class=\"view-tab active\" type=\"button\" role=\"tab\" aria-selected=\"true\">Licenses &amp; Resets</button>\n            <button id=\"tab-resellers\" class=\"view-tab\" type=\"button\" role=\"tab\" aria-selected=\"false\">Resellers</button>\n            <button id=\"tab-website\" class=\"view-tab\" type=\"button\" role=\"tab\" aria-selected=\"false\">Website &amp; Pricing</button>\n          </div>\n          <button class=\"button primary\" type=\"button\" id=\"new-license\">Create license</button>\n          <button class=\"button primary\" type=\"button\" id=\"new-reseller\" hidden>Create reseller</button>\n        </div>\n      </div>\n      <div id=\"licenses-panel\">\n        <div class=\"overview\" aria-label=\"License summary\"><div><span>Total licenses</span><strong id=\"stat-total\">—</strong></div><div><span>Enabled</span><strong id=\"stat-enabled\">—</strong></div><div><span>Disabled</span><strong id=\"stat-disabled\">—</strong></div><div><span>Registered devices</span><strong id=\"stat-devices\">—</strong></div><div><span>Clips downloaded</span><strong id=\"stat-downloads\">—</strong></div><div><span>Reset requests</span><strong id=\"stat-resets\">—</strong></div></div>\n        <section class=\"create-panel\" id=\"create-panel\" hidden aria-labelledby=\"create-heading\"><div class=\"section-heading\"><div><h2 id=\"create-heading\">Create a license</h2><p>Choose how many devices can use this key and how long it lasts.</p></div><button class=\"button quiet\" id=\"cancel-create\" type=\"button\">Cancel</button></div>\n          <form id=\"create\"><div class=\"create-grid\"><label>Label <span class=\"optional\">Optional</span><input id=\"label\" maxlength=\"120\" placeholder=\"Customer or note\"></label><label>Device limit<input id=\"max\" type=\"number\" min=\"1\" max=\"10000\" value=\"1\" required></label><label>Duration in days<input id=\"days\" type=\"number\" min=\"0\" max=\"36500\" value=\"30\" required></label></div><p class=\"field-help\">The countdown starts on first activation. Enter 0 for a key that never expires.</p><button class=\"button primary\" id=\"create-submit\" type=\"submit\">Generate key</button></form>\n        </section>\n        <section id=\"newkey-panel\" class=\"key-panel\" hidden aria-labelledby=\"newkey-title\"><div><h2 id=\"newkey-title\">Your new license key</h2><p id=\"newkey-desc\">Copy this key now or anytime later from the user’s license card below.</p><code id=\"newkey\" tabindex=\"0\"></code></div><div class=\"key-actions\"><button class=\"button primary\" type=\"button\" id=\"copy-key\">Copy key</button><button class=\"button secondary\" type=\"button\" id=\"copy-key-msg\">Copy customer message</button><button class=\"button secondary\" type=\"button\" id=\"dismiss-key\">Hide banner</button></div></section>\n        <section id=\"resets-section\" class=\"reset-section\" aria-labelledby=\"resets-heading\"><div class=\"section-heading list-heading\"><div><h2 id=\"resets-heading\">Device reset requests</h2><p>Read user requests to switch PCs. Approving clears registered devices and notifies the user in the app.</p></div><span id=\"pending-resets-badge\" class=\"badge pending\" hidden>0 pending</span></div><div id=\"reset-list\" class=\"reset-list\"></div></section>\n        <section class=\"license-section\" aria-labelledby=\"licenses-heading\"><div class=\"section-heading list-heading\"><div><h2 id=\"licenses-heading\">Licenses</h2><p>Review access, view or copy each user’s license key, edit limits, or remove an activated device.</p></div><div class=\"list-tools\"><label class=\"search-label\"><span class=\"sr-only\">Search licenses</span><input id=\"search\" type=\"search\" placeholder=\"Search labels, keys, or IDs\" autocomplete=\"off\"></label><button class=\"button secondary\" id=\"refresh\" type=\"button\">Refresh</button></div></div><div id=\"licenses\" class=\"license-list\"></div><p class=\"list-note\">Showing up to 500 licenses and 10,000 device records. All keys remain enforced.</p></section>\n        <div id=\"save-bar\" class=\"save-bar\" role=\"region\" aria-label=\"Save license changes\"><div class=\"save-bar-status\"><span class=\"save-dot\" aria-hidden=\"true\"></span><span id=\"save-status\">All changes saved</span></div><div class=\"save-bar-actions\"><button class=\"button quiet\" id=\"discard-all\" type=\"button\" hidden>Discard</button><button class=\"button primary\" id=\"save-all\" type=\"button\" disabled>Save all changes</button></div></div>\n      </div>\n      <section id=\"resellers-panel\" class=\"site-editor\" hidden aria-labelledby=\"resellers-heading\">\n        <div class=\"overview reseller-overview\" aria-label=\"Reseller summary\">\n          <div><span>Resellers</span><strong id=\"stat-resellers-total\">—</strong></div>\n          <div><span>Active partners</span><strong id=\"stat-resellers-active\">—</strong></div>\n          <div><span>Points remaining</span><strong id=\"stat-resellers-remaining\">—</strong></div>\n          <div><span>Points spent</span><strong id=\"stat-resellers-issued\">—</strong></div>\n        </div>\n        <section class=\"create-panel\" id=\"create-reseller-panel\" hidden aria-labelledby=\"create-reseller-heading\">\n          <div class=\"section-heading\"><div><h2 id=\"create-reseller-heading\">Create a reseller license</h2><p>Generates a separate RS- reseller key with a points balance. Each customer key deducts points based on duration and device count.</p></div><button class=\"button quiet\" id=\"cancel-create-reseller\" type=\"button\">Cancel</button></div>\n          <form id=\"create-reseller-form\">\n            <div class=\"site-grid\">\n              <label>Reseller / Partner name<input id=\"rsl-name\" maxlength=\"80\" placeholder=\"Partner store or reseller name\" required></label>\n              <label>Contact <span class=\"optional\">Optional</span><input id=\"rsl-contact\" maxlength=\"120\" placeholder=\"Email, Discord, or handle\"></label>\n              <label>Starting points balance<input id=\"rsl-credits\" type=\"number\" min=\"1\" max=\"1000000\" value=\"250\" required></label>\n              <label>Max days per customer key<input id=\"rsl-max-days\" type=\"number\" min=\"1\" max=\"36500\" value=\"365\" required></label>\n              <label>Max devices per customer key<input id=\"rsl-max-devices\" type=\"number\" min=\"1\" max=\"1000\" value=\"3\" required></label>\n              <label>Reseller access duration (days · 0 = never)<input id=\"rsl-days\" type=\"number\" min=\"0\" max=\"36500\" value=\"0\" required></label>\n              <label class=\"switch-label span-3\"><input id=\"rsl-allow-lifetime\" type=\"checkbox\">Allow this reseller to issue Lifetime (0-day) customer keys</label>\n            </div>\n            <p class=\"field-help\">Resellers spend points from their balance whenever they generate or upgrade customer keys according to the Points Pricing Schedule below.</p>\n            <button class=\"button primary\" id=\"create-reseller-submit\" type=\"submit\">Generate reseller key</button>\n          </form>\n        </section>\n        <section id=\"new-reseller-key-panel\" class=\"key-panel reseller-key-panel\" hidden aria-labelledby=\"new-reseller-key-title\">\n          <div>\n            <h2 id=\"new-reseller-key-title\">New reseller access license (RS-)</h2>\n            <p id=\"new-reseller-key-desc\">Send this separate reseller key to your partner for the Reseller Portal. It also remains saved on their reseller card below.</p>\n            <code id=\"new-reseller-key\" tabindex=\"0\"></code>\n          </div>\n          <div class=\"key-actions\">\n            <button class=\"button primary\" type=\"button\" id=\"copy-reseller-key\">Copy reseller key</button>\n            <button class=\"button secondary\" type=\"button\" id=\"copy-reseller-msg\">Copy partner message</button>\n            <button class=\"button secondary\" type=\"button\" id=\"dismiss-reseller-key\">Hide banner</button>\n          </div>\n        </section>\n        <div class=\"site-card\" id=\"reseller-points-card\">\n          <div class=\"section-heading list-heading\">\n            <div><h2>Reseller points pricing schedule</h2><p>Set how many points each customer license tier costs. Extra devices add a percentage surcharge per additional PC.</p></div>\n            <span id=\"points-sync-status\" class=\"site-sync-status\">Synced to Reseller Portal</span>\n          </div>\n          <div class=\"site-grid\">\n            <label>1–7 days (points)<input id=\"pts-7\" type=\"number\" min=\"1\" max=\"100000\" value=\"3\"></label>\n            <label>8–30 days (points)<input id=\"pts-30\" type=\"number\" min=\"1\" max=\"100000\" value=\"10\"></label>\n            <label>31–90 days (points)<input id=\"pts-90\" type=\"number\" min=\"1\" max=\"100000\" value=\"25\"></label>\n            <label>91–180 days (points)<input id=\"pts-180\" type=\"number\" min=\"1\" max=\"100000\" value=\"45\"></label>\n            <label>181–365 days (points)<input id=\"pts-365\" type=\"number\" min=\"1\" max=\"100000\" value=\"80\"></label>\n            <label>Lifetime · 0 days (points)<input id=\"pts-lifetime\" type=\"number\" min=\"1\" max=\"100000\" value=\"150\"></label>\n            <label class=\"span-2\">Extra PC surcharge (% of base tier per additional device · 0–200%)<input id=\"pts-extra-pct\" type=\"number\" min=\"0\" max=\"200\" value=\"50\"></label>\n          </div>\n          <div class=\"site-save-row\">\n            <span class=\"field-help\" id=\"points-updated-note\">Example at default rates: 30d 1 PC = 10 pts · 30d 2 PCs = 15 pts · 365d 2 PCs = 120 pts.</span>\n            <button id=\"save-reseller-points\" class=\"button primary\" type=\"button\">Save points pricing</button>\n          </div>\n        </div>\n        <section class=\"license-section\" aria-labelledby=\"resellers-heading\">\n          <div class=\"section-heading list-heading\">\n            <div><h2 id=\"resellers-heading\">Reseller accounts</h2><p>Issue separate RS- reseller licenses, top up point balances, rotate compromised keys, or pause reseller access instantly.</p></div>\n            <button class=\"button secondary\" id=\"refresh-resellers\" type=\"button\">Refresh</button>\n          </div>\n          <div id=\"resellers-list\" class=\"license-list\"></div>\n        </section>\n      </section>\n      <section id=\"website-panel\" class=\"site-editor\" hidden aria-labelledby=\"website-heading\">\n        <div class=\"site-card\">\n          <div class=\"section-heading list-heading\">\n            <div><h2 id=\"website-heading\">Main website &amp; download link</h2><p>Changes saved here sync automatically to your public Clip Downloader website. Prices auto-convert to each visitor’s local currency from their IP.</p></div>\n            <span id=\"site-sync-status\" class=\"site-sync-status\">Ready to sync</span>\n          </div>\n          <div class=\"site-grid\">\n            <label>App name<input id=\"site-brand\" maxlength=\"60\" placeholder=\"Clip Downloader\"></label>\n            <label>Release version<input id=\"site-version\" maxlength=\"32\" placeholder=\"v2.0.1\"></label>\n            <label>Base pricing currency<select id=\"site-currency\"></select></label>\n            <label class=\"span-2\">Hero headline<input id=\"site-hero-title\" maxlength=\"140\" placeholder=\"Save any clip in original quality, without the clutter.\"></label>\n            <label>Download button label<input id=\"site-download-label\" maxlength=\"50\" placeholder=\"Download for Windows\"></label>\n            <label class=\"span-3\">Hero subheadline<textarea id=\"site-hero-subtitle\" maxlength=\"360\" rows=\"2\"></textarea></label>\n            <label class=\"span-2\">Windows installer download URL<input id=\"site-download-url\" type=\"url\" maxlength=\"400\" placeholder=\"https://autodownloader-r2.../setup.exe\"></label>\n            <label>Default buy / contact link <span class=\"optional\">Optional</span><input id=\"site-purchase-url\" maxlength=\"400\" placeholder=\"https://... or mailto:you@example.com\"></label>\n            <label class=\"span-3\">Trust / compatibility note<input id=\"site-support-note\" maxlength=\"200\" placeholder=\"Windows 10 & 11 (64-bit) · Signed installer\"></label>\n          </div>\n        </div>\n        <div class=\"site-card\">\n          <div class=\"section-heading list-heading\">\n            <div><h2>Pricing plans</h2><p>Edit prices, duration in days (0 = Lifetime), device limits, and features. Visitors automatically see these converted to their country’s currency.</p></div>\n            <button id=\"add-plan\" class=\"button secondary\" type=\"button\">Add plan</button>\n          </div>\n          <div id=\"plan-editor-list\" class=\"plan-editor-list\"></div>\n          <div class=\"site-save-row\">\n            <span class=\"field-help\" id=\"site-updated-note\">Live synced via /api/public/site</span>\n            <button id=\"save-site\" class=\"button primary\" type=\"button\">Save &amp; sync to website</button>\n          </div>\n        </div>\n        <div class=\"site-card\" id=\"referral-card\">\n          <div class=\"section-heading list-heading\">\n            <div><h2>Referral clip rewards</h2><p>Let users share a personal referral code to earn free clip downloads in the desktop app before buying a license.</p></div>\n            <span id=\"ref-stats-summary\" class=\"site-sync-status\">0 referrals · 0 free clips used</span>\n          </div>\n          <div class=\"site-grid\">\n            <label>Starter free clips per new PC<input id=\"ref-starter\" type=\"number\" min=\"0\" max=\"100\" value=\"2\"></label>\n            <label>Bonus clips for inviter<input id=\"ref-referrer-reward\" type=\"number\" min=\"0\" max=\"100\" value=\"5\"></label>\n            <label>Bonus clips for invited friend<input id=\"ref-referee-reward\" type=\"number\" min=\"0\" max=\"100\" value=\"3\"></label>\n            <label>Max referrals per account<input id=\"ref-max-referrals\" type=\"number\" min=\"1\" max=\"1000\" value=\"50\"></label>\n            <label class=\"switch-label span-2\"><input id=\"ref-enabled\" type=\"checkbox\" checked>Enable referral free clip downloads</label>\n          </div>\n          <div class=\"site-save-row\">\n            <span class=\"field-help\" id=\"ref-updated-note\">Each new Windows PC gets a unique REF-XXXXXX code automatically.</span>\n            <button id=\"save-referrals\" class=\"button primary\" type=\"button\">Save referral rewards</button>\n          </div>\n        </div>\n      </section>\n    </section>\n    <div id=\"feedback\" class=\"feedback\" role=\"status\" aria-live=\"polite\" hidden></div>\n  </main>\n  <footer>Clip Downloader <span>·</span> License management</footer>\n</body>\n</html>\n";
const ADMIN_CSS="[hidden]{display:none!important}*{box-sizing:border-box}html{font-family:\"Segoe UI\",system-ui,sans-serif;color:#1d2330;background:#f6f7fa}body{margin:0;min-height:100vh;display:flex;flex-direction:column;font-size:15px;line-height:1.5}::selection{background:#ddd5ff;color:#21134b}:focus-visible{outline:3px solid #8269ee;outline-offset:3px}button,input,textarea{font:inherit}button{cursor:pointer}button:disabled{opacity:.6;cursor:wait}input,textarea{width:100%;color:#1d2330;border:1px solid #cbd0dc;background:white;border-radius:8px;padding:10px 12px;min-width:0}input:hover,textarea:hover{border-color:#979eaf}input:focus,textarea:focus{border-color:#5941c1}input::placeholder,textarea::placeholder{color:#697182}input[type=checkbox]{width:17px;height:17px;accent-color:#5941c1}textarea{resize:vertical;min-height:74px}.topbar{height:74px;padding:0 max(24px,calc((100vw - 1180px)/2));display:flex;align-items:center;justify-content:space-between;background:#fff;border-bottom:1px solid #e3e5ed}.brand{display:flex;align-items:center;gap:12px;color:#1d2330;text-decoration:none;font-weight:700;line-height:1.2}.brand small{display:block;margin-top:4px;font-size:12px;font-weight:400;color:#5c6473}.brand-mark,.security-mark{display:grid;place-items:center;background:#5941c1;color:#fff;border-radius:10px;width:39px;height:39px;flex:none}.brand-mark svg{width:23px;height:23px}main{width:min(1180px,calc(100% - 48px));margin:0 auto;flex:1}.loading{padding:80px 0;color:#5c6473}.signin-view{width:min(100%,460px);margin:clamp(48px,10vh,120px) auto 60px;background:white;border:1px solid #e2e4ed;border-radius:15px;padding:36px;box-shadow:0 10px 30px rgba(24,30,52,.06)}.signin-copy h1{font-size:28px;line-height:1.2;letter-spacing:-.025em;margin:24px 0 8px}.signin-copy p,.page-heading p,.section-heading p{color:#5c6473;margin:0}.signin-copy p{max-width:38ch}.security-mark{width:44px;height:44px;background:#eeeafd;color:#5941c1}.security-mark svg{width:24px;height:24px}.login-form{margin-top:28px}.login-form>label:first-child,label{font-weight:600;font-size:14px}.password-field{position:relative;margin-top:7px}.password-field input{padding-right:75px}.password-toggle{position:absolute;right:6px;top:5px;bottom:5px;padding:0 10px;color:#5941c1;background:transparent;border:0;font-size:13px;font-weight:600}.remember{display:flex;align-items:flex-start;gap:10px;margin:20px 0 24px;cursor:pointer}.remember input{margin:3px 0 0}.remember strong,.remember small{display:block}.remember small{font-weight:400;color:#5c6473;margin-top:1px}.help,.field-help,.list-note{font-size:13px;color:#5c6473}.help{margin:18px 0 0}.button{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px;padding:10px 16px;min-height:42px;font-weight:650;font-size:14px;border:1px solid transparent;transition:background-color .15s,border-color .15s,color .15s}.button.primary{background:#5941c1;color:white}.button.primary:hover{background:#47329f}.button.secondary{background:#fff;color:#293044;border-color:#cbd0dc}.button.secondary:hover{background:#f3f2fa}.button.quiet{background:transparent;color:#4a5060}.button.quiet:hover{background:#f0eef9;color:#3c2d8a}.button.danger{background:#fff;color:#a42f37;border-color:#e3c4c5}.button.danger:hover{background:#fff4f4}.wide{width:100%}.page-heading{display:flex;align-items:end;justify-content:space-between;gap:20px;margin:38px 0 25px}.page-heading h1{font-size:28px;letter-spacing:-.025em;line-height:1.2;margin:0 0 6px}.overview{display:grid;grid-template-columns:repeat(4,1fr);background:#fff;border:1px solid #e2e4ed;border-radius:12px;margin-bottom:26px}.overview>div{padding:19px 22px;border-right:1px solid #e7e8ef}.overview>div:last-child{border:0}.overview span{display:block;color:#5c6473;font-size:13px}.overview strong{display:block;font-size:23px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:3px}.create-panel,.key-panel,.license-section{background:#fff;border:1px solid #e2e4ed;border-radius:12px}.create-panel{padding:24px;margin-bottom:20px}.section-heading{display:flex;justify-content:space-between;align-items:start;gap:18px}.section-heading h2,.key-panel h2{font-size:18px;line-height:1.3;margin:0 0 5px}.section-heading p,.key-panel p{font-size:14px}.create-grid{display:grid;grid-template-columns:2fr 1fr 1fr;gap:16px;margin-top:22px}.create-grid label,.edit-grid label{display:block}.create-grid input,.edit-grid input,.edit-grid textarea{display:block;margin-top:6px}.optional{font-size:12px;color:#777e8d;font-weight:400}.field-help{margin:9px 0 18px}.key-panel{padding:22px 24px;margin-bottom:20px;display:flex;align-items:center;justify-content:space-between;gap:20px;background:#f3f0ff;border-color:#d9d0fc}.key-panel p{color:#4d4661;margin:0 0 12px}.key-panel code{display:inline-block;max-width:100%;overflow-wrap:anywhere;font:600 14px Consolas,monospace;color:#31226d;user-select:all}.key-actions{display:flex;gap:8px;flex-wrap:wrap}.license-section{padding:24px}.list-heading{align-items:center;padding-bottom:20px;border-bottom:1px solid #edf0f5}.list-tools{display:flex;gap:9px}.search-label input{width:225px}.license-list{display:grid}.license{padding:20px 0;border-bottom:1px solid #edf0f5}.license:last-child{border-bottom:0}.license-header{display:flex;justify-content:space-between;gap:18px;align-items:center}.license-header h3{font-size:16px;line-height:1.3;margin:0}.license-heading{display:flex;gap:9px;align-items:center;flex-wrap:wrap}.badge{display:inline-flex;border-radius:99px;padding:3px 9px;font-size:12px;font-weight:650}.badge.enabled{color:#216346;background:#e8f5ed}.badge.disabled{color:#96393a;background:#fcf0f0}.badge.expired{color:#8a5610;background:#fff4df}.license-subtitle{font-size:13px;color:#5c6473;margin:6px 0 0;overflow-wrap:anywhere}.license-stats{display:flex;gap:25px;flex-wrap:wrap;margin-top:14px;color:#515968;font-size:13px}.license-stats strong{color:#252c3b;font-weight:600}.license-details{margin-top:18px;padding-top:18px;border-top:1px solid #edf0f5}.edit-grid{display:grid;grid-template-columns:1fr 1fr 2fr;gap:14px}.edit-grid .switch-label{display:flex;align-items:center;gap:8px;grid-column:1/-1}.edit-grid .switch-label input{margin:0}.details-actions{display:flex;gap:9px;margin-top:15px}.devices-title{font-size:14px;margin:24px 0 8px}.device{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-top:1px solid #edf0f5}.device p{margin:2px 0;color:#5c6473;font-size:13px;overflow-wrap:anywhere}.device strong{font-size:13px;overflow-wrap:anywhere}.device .button{min-height:34px;padding:6px 10px;flex:none}.empty{padding:32px 12px;text-align:center;color:#5c6473}.empty strong{display:block;color:#293044;margin-bottom:4px}.list-note{border-top:1px solid #edf0f5;padding-top:14px;margin:0}.feedback{position:fixed;right:24px;bottom:24px;max-width:min(420px,calc(100vw - 48px));padding:12px 16px;color:#fff;background:#293044;border-radius:8px;box-shadow:0 8px 20px rgba(24,30,52,.18);z-index:3}.feedback.error{background:#9f2c2c}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}footer{width:min(1180px,calc(100% - 48px));margin:30px auto;color:#697182;font-size:12px}footer span{margin:0 4px}@media(max-width:760px){.overview{grid-template-columns:1fr 1fr}.overview>div:nth-child(2){border-right:0}.overview>div:nth-child(-n+2){border-bottom:1px solid #e7e8ef}.create-grid{grid-template-columns:1fr 1fr}.create-grid label:first-child{grid-column:1/-1}.edit-grid{grid-template-columns:1fr 1fr}.edit-grid .reason{grid-column:1/-1}.list-heading{align-items:stretch;flex-direction:column}.list-tools{width:100%}.search-label{flex:1}.search-label input{width:100%}}@media(max-width:480px){main,footer{width:calc(100% - 32px)}.topbar{padding:0 16px}.signin-view{padding:26px 22px}.page-heading{align-items:start;flex-direction:column;margin-top:28px}.page-heading>.button{width:100%}.license-section,.create-panel{padding:18px}.key-panel{align-items:stretch;flex-direction:column}.key-actions .button{flex:1}.license-header{align-items:start}.device{align-items:start;flex-direction:column}.overview>div{padding:15px}.create-grid{grid-template-columns:1fr}.create-grid label:first-child{grid-column:auto}.edit-grid{grid-template-columns:1fr}.edit-grid .reason,.edit-grid .switch-label{grid-column:auto}}\n[hidden]{display:none!important}\n.overview span{color:#b0b5c4}\nhtml{color:#e9ebf2;background:#11131b;color-scheme:dark;scroll-padding-bottom:110px}::selection{background:#614bc1;color:#fff}input,textarea,select{color:#edf0f8;background:#181b27;border:1px solid #414558;border-radius:8px;padding:10px 12px;width:100%;font:inherit;min-width:0}input:hover,textarea:hover,select:hover{border-color:#797f92}input:focus,textarea:focus,select:focus{border-color:#a99aff}input::placeholder,textarea::placeholder{color:#a4aabc}.topbar{background:#181b25;border-color:#333747}.brand{color:#f0f1f6}.brand small,.loading,.signin-copy p,.page-heading p,.section-heading p,.remember small,.help,.field-help,.list-note,.license-subtitle,.device p,.empty,footer{color:#b0b5c4}.signin-view,.overview,.create-panel,.license-section,.reset-section,.site-card{background:#1b1e29;border:1px solid #353a4c;border-radius:12px}.overview{grid-template-columns:repeat(6,1fr)}.signin-view{box-shadow:0 10px 32px rgba(0,0,0,.25)}.security-mark{background:#302a4f;color:#c6baff}.overview>div,.overview>div:nth-child(-n+2),.list-heading,.license,.license-details,.device,.list-note,.reset-item{border-color:#363a4a}.overview strong,.license-stats strong,.empty strong{color:#f0f1f6}.license-stats{color:#bfc4d1}.optional{color:#a9afbd}.button.primary{background:#826aeb;color:#fff}.button.primary:hover{background:#7057db}.button.secondary{background:#242835;color:#e7eaf3;border-color:#484d60}.button.secondary:hover{background:#34394a}.button.quiet{color:#d4d7e2}.button.quiet:hover{background:#323544;color:#fff}.button.danger{background:#302329;color:#ffb6bd;border-color:#72464c}.button.danger:hover{background:#4b292f}.password-toggle{color:#c8bcff}.key-panel{background:#30294a;border-color:#5c4a91}.key-panel p{color:#dfd7f6}.key-panel code{color:#f4edff}.badge.enabled{color:#a8ecc4;background:#244136}.badge.disabled{color:#ffc4ca;background:#492c32}.badge.expired,.badge.pending{color:#f5d491;background:#4b3b23}.badge.unsaved{color:#d8ccff;background:#3a2d6b}.feedback{top:86px;bottom:auto;z-index:20;background:#2f3649;border:1px solid #4c5368;color:#fff;box-shadow:0 12px 28px rgba(0,0,0,.38)}.feedback.error{background:#953c48;border-color:#c25c69}.license.dirty{border-left:3px solid #826aeb;padding-left:14px;margin-left:-17px}.reset-section{padding:24px;margin-bottom:20px}.reset-list{display:grid}.reset-item{padding:18px 0;border-bottom:1px solid #363a4a}.reset-item:last-child{border-bottom:0}.reset-top{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}.reset-meta{font-size:13px;color:#b0b5c4;margin:4px 0 0;overflow-wrap:anywhere}.reset-reason{margin:12px 0;padding:12px 14px;background:#141722;border:1px solid #2e3345;border-radius:9px;color:#edf0f8;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}.reset-controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px}.reset-controls input{flex:1;min-width:220px}.reset-note{font-size:13px;color:#c8bcff;margin:8px 0 0}.save-bar{position:sticky;bottom:16px;margin-top:20px;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;background:rgba(27,30,41,.96);backdrop-filter:blur(8px);border:1px solid #353a4c;border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.45);z-index:2;transition:border-color .15s,box-shadow .15s}.save-bar.dirty{border-color:#826aeb;box-shadow:0 12px 32px rgba(130,106,235,.26)}.save-bar-status{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:600;color:#b0b5c4}.save-bar.dirty .save-bar-status{color:#f0f1f6}.save-dot{width:8px;height:8px;border-radius:99px;background:#596075;flex:none}.save-bar.dirty .save-dot{background:#826aeb;box-shadow:0 0 0 4px rgba(130,106,235,.22)}.save-bar-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.save-bar button:disabled{cursor:not-allowed}.heading-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.view-tabs{display:inline-flex;background:#181b25;border:1px solid #353a4c;border-radius:9px;padding:3px;gap:4px}.view-tab{background:transparent;color:#b0b5c4;border:0;border-radius:6px;padding:8px 14px;font-size:13px;font-weight:650;white-space:nowrap}.view-tab:hover{color:#f0f1f6}.view-tab.active{background:#826aeb;color:#fff}.site-editor{display:grid;gap:20px}.site-card{padding:24px}.site-sync-status{font-size:13px;color:#a8ecc4;font-weight:600;white-space:nowrap}.site-sync-status.unsaved{color:#f5d491}.site-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-top:20px}.site-grid label{display:block}.site-grid input,.site-grid textarea,.site-grid select{display:block;margin-top:6px}.site-grid .span-2{grid-column:span 2}.site-grid .span-3{grid-column:1/-1}.site-grid .switch-label{display:flex;align-items:center;gap:10px;align-self:end;padding-bottom:10px}.site-grid .switch-label input{margin:0;width:17px}.plan-editor-list{display:grid;gap:16px;margin-top:20px}.plan-editor-card{background:#141722;border:1px solid #353a4c;border-radius:10px;padding:18px}.plan-editor-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.plan-editor-head h3{margin:0;font-size:15px;color:#f0f1f6}.plan-editor-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.plan-editor-grid label{display:block;font-size:13px}.plan-editor-grid input,.plan-editor-grid textarea{display:block;margin-top:5px}.plan-editor-grid .span-2{grid-column:span 2}.plan-editor-grid .span-4{grid-column:1/-1}.plan-editor-grid .switch-label{display:flex;align-items:center;gap:8px;align-self:end;padding-bottom:10px}.plan-editor-grid .switch-label input{margin:0;width:17px}.site-save-row{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-top:20px;padding-top:16px;border-top:1px solid #363a4a;flex-wrap:wrap}@media(max-width:860px){.site-grid{grid-template-columns:1fr 1fr}.site-grid .span-2,.site-grid .span-3{grid-column:1/-1}.plan-editor-grid{grid-template-columns:1fr 1fr}.plan-editor-grid .span-2,.plan-editor-grid .span-4{grid-column:1/-1}}@media(max-width:760px){.overview{grid-template-columns:repeat(2,1fr)}}@media(max-width:480px){.save-bar{flex-direction:column;align-items:stretch}.save-bar-actions{width:100%}.save-bar-actions .button{flex:1}.reset-section,.site-card{padding:18px}.site-grid,.plan-editor-grid{grid-template-columns:1fr}}\n\n\n.reseller-overview{grid-template-columns:repeat(4,1fr)}\n.reseller-key-panel{background:#18332c;border-color:#2b6b58}\n.reseller-key-panel p{color:#c9f0e2}\n.reseller-key-panel code{color:#ecfff8}\n.saved-key-row{margin-top:12px;padding:10px 12px;border-radius:9px;background:#141722;border:1px solid #2e3345;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}\n.saved-key-row.reseller-saved-key{background:#12221e;border-color:#265244}\n.saved-key-label{font-size:12px;font-weight:600;color:#9ea6bc;margin-right:8px}\n.saved-key-code{font:600 13px Consolas,monospace;color:#e7e2ff;overflow-wrap:anywhere;user-select:all}\n.saved-key-row.reseller-saved-key .saved-key-code{color:#a8ecc4}\n.saved-key-empty{font-size:12px;color:#8e96ad}\n.saved-key-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none}\n.saved-key-row .button{min-height:34px;padding:6px 12px;font-size:13px;flex:none}\n.regen-confirm{margin-top:8px;padding:12px 14px;border-radius:9px;background:#261c24;border:1px solid #6b3d46;display:flex;flex-direction:column;gap:10px;font-size:13px;color:#ffd9de}\n.regen-confirm-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}\n.regen-confirm strong{color:#fff}\n.regen-details{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:#e7c2c8;padding-top:6px;border-top:1px solid rgba(255,217,222,.14)}\n.regen-details span strong{color:#fff}\n.regen-option{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:500;color:#ffe6ea;cursor:pointer}\n.regen-option input{width:15px;height:15px;margin:0;flex:none;accent-color:#826aeb}\n.regen-confirm-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex:none}\n.regen-confirm .button{min-height:32px;padding:5px 11px;font-size:12px}\n.saved-key-row.just-regenerated{border-color:#826aeb;background:#201b36}\n.saved-key-row.reseller-saved-key.just-regenerated{border-color:#34a87e;background:#143026}\n.regen-badge{display:inline-flex;align-items:center;border-radius:99px;padding:2px 8px;font-size:11px;font-weight:650;color:#d8ccff;background:#3a2d6b;margin-left:8px}\n.saved-key-row.reseller-saved-key .regen-badge{color:#b6f5d7;background:#1f4e3c}\n.recovery-box{margin-top:18px;padding:14px 16px;border-radius:9px;background:#141722;border:1px solid #32374a;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}\n.recovery-box h4{margin:0 0 3px;font-size:14px;color:#f0f1f6}\n.recovery-box p{margin:0;font-size:12px;color:#a8b0c4;max-width:62ch}\n@media(max-width:760px){.reseller-overview{grid-template-columns:repeat(2,1fr)}}\n\n";
const ADMIN_JS="'use strict';\nconst $ = id => document.getElementById(id);\nlet currentLicenses=[], currentDevices=[], currentResets=[], currentResellers=[], currentPointsConfig=null, currentSite=null, currentReferral=null, currentReferralSummary=null, supportedCurrencies=['USD','EUR','GBP','PHP','JPY','INR','AUD','CAD','SGD'], activeAdminTab='licenses', newKey='', newResellerKey='', flashTimer, savingAll=false, savingSite=false, savingReferrals=false, savingPoints=false, siteDirty=false, referralDirty=false;\nconst drafts = new Map(), expandedIds = new Set(), expandedResellerIds = new Set();\nlet pendingRegenLicenseId = null, pendingRegenClearDevices = false, pendingRegenResellerId = null, lastRegenLicenseId = null, lastRegenResellerId = null, newKeyMessage = '', newResellerMessage = '';\nfunction node(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x}\nasync function copyText(text,label){try{await navigator.clipboard.writeText(text);announce(label+' copied.')}catch{const a=document.createElement('textarea');a.value=text;a.setAttribute('readonly','');a.style.position='fixed';a.style.opacity='0';document.body.appendChild(a);a.select();const ok=document.execCommand('copy');a.remove();announce(ok?label+' copied.':'Select the key and copy it manually.',!ok)}}\nfunction announce(message,isError){const box=$('feedback');clearTimeout(flashTimer);box.textContent=message;box.classList.toggle('error',!!isError);box.hidden=false;flashTimer=setTimeout(()=>box.hidden=true,7000)}\nfunction clearDrafts(){drafts.clear();updateSaveBar()}\nfunction setSiteDirty(dirty){\n  siteDirty=!!dirty;\n  const st=$('site-sync-status');\n  if(!st)return;\n  st.classList.toggle('unsaved',siteDirty);\n  st.textContent=siteDirty?'Unsaved website changes':(currentSite&&currentSite.updatedAt?'Synced to main website':'Ready to sync');\n}\nfunction setReferralDirty(dirty){\n  referralDirty=!!dirty;\n  const note=$('ref-updated-note');\n  if(!note)return;\n  if(referralDirty){\n    note.textContent='Unsaved referral reward changes — click Save referral rewards to apply.';\n  }else if(currentReferral&&currentReferral.updatedAt){\n    note.textContent='Last updated '+dateTime(currentReferral.updatedAt,'just now')+' · Synced to desktop app and website';\n  }else{\n    note.textContent='Each new Windows PC gets a unique REF-XXXXXX code automatically.';\n  }\n}\nfunction setAdminTab(tab){\n  activeAdminTab=tab;\n  const isLic=tab==='licenses', isRsl=tab==='resellers', isSite=tab==='website';\n  if($('licenses-panel'))$('licenses-panel').hidden=!isLic;\n  if($('resellers-panel'))$('resellers-panel').hidden=!isRsl;\n  if($('website-panel'))$('website-panel').hidden=!isSite;\n  if($('new-license'))$('new-license').hidden=!isLic;\n  if($('new-reseller'))$('new-reseller').hidden=!isRsl;\n  if($('tab-licenses')){$('tab-licenses').classList.toggle('active',isLic);$('tab-licenses').setAttribute('aria-selected',String(isLic))}\n  if($('tab-resellers')){$('tab-resellers').classList.toggle('active',isRsl);$('tab-resellers').setAttribute('aria-selected',String(isRsl))}\n  if($('tab-website')){$('tab-website').classList.toggle('active',isSite);$('tab-website').setAttribute('aria-selected',String(isSite))}\n}\nfunction showLogin(){ $('loading').hidden=true;$('manage').hidden=true;$('logout').hidden=true;$('signin-view').hidden=false;$('licenses').replaceChildren();if($('reset-list'))$('reset-list').replaceChildren();if($('resellers-list'))$('resellers-list').replaceChildren();currentLicenses=[];currentDevices=[];currentResets=[];currentResellers=[];currentSite=null;siteDirty=false;referralDirty=false;expandedIds.clear();expandedResellerIds.clear();clearDrafts() }\nfunction showDashboard(){ $('loading').hidden=true;$('signin-view').hidden=true;$('manage').hidden=false;$('logout').hidden=false;setAdminTab(activeAdminTab);updateSaveBar() }\nasync function call(path,data){let response;try{response=await fetch('/api/admin/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data||{})})}catch(e){throw Error('Unable to reach the server. Check your connection and try again.')};let result;try{result=await response.json()}catch(e){throw Error('The server returned an unexpected response. Try again.')};if(!response.ok){if(response.status===401&&path!=='login'){showLogin();throw Error('Your session has ended. Please sign in again.')}throw Error(result.error||'The request failed. Please try again.')}return result}\nfunction button(text,cls,click){const b=node('button',text,'button '+cls);b.type='button';b.addEventListener('click',click);return b}\nfunction date(value,fallback){if(!value)return fallback;const d=new Date(value);return isNaN(d.getTime())?value:d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}\nfunction field(text,control,cls){const label=node('label',undefined,cls);label.append(document.createTextNode(text),control);return label}\nfunction getStatus(license){if(!license.enabled)return ['Disabled','disabled'];if(license.expires_at&&Date.parse(license.expires_at)<=Date.now())return ['Expired','expired'];return ['Enabled','enabled']}\nfunction isDraftDirty(license,draft){return draft.maxDevices!==String(license.max_devices)||draft.days!==String(license.days)||draft.message!==(license.message||'')||draft.enabled!==!!license.enabled}\nfunction updateSaveBar(){\n  const bar=$('save-bar'), status=$('save-status'), saveBtn=$('save-all'), discardBtn=$('discard-all');\n  if(!bar)return;\n  const count=drafts.size;\n  bar.classList.toggle('dirty',count>0);\n  if(savingAll){\n    status.textContent='Saving changes…';\n    saveBtn.disabled=true;\n    saveBtn.textContent='Saving…';\n    discardBtn.hidden=true;\n    return;\n  }\n  if(count===0){\n    status.textContent='All changes saved';\n    saveBtn.disabled=true;\n    saveBtn.textContent='Save all changes';\n    discardBtn.hidden=true;\n  }else{\n    status.textContent=count===1?'1 license has unsaved changes':count+' licenses have unsaved changes';\n    saveBtn.disabled=false;\n    saveBtn.textContent='Save all changes ('+count+')';\n    discardBtn.hidden=false;\n  }\n}\nfunction dateTime(value,fallback){if(!value)return fallback;const d=new Date(value);return isNaN(d.getTime())?value:d.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}\nfunction formatRemainingMs(expiresAt){\n  if(!expiresAt)return 'Lifetime';\n  const ms=Date.parse(expiresAt)-Date.now();\n  if(isNaN(ms))return '—';\n  if(ms<=0)return 'Expired';\n  const totalMins=Math.ceil(ms/60000);\n  const d=Math.floor(totalMins/1440), h=Math.floor((totalMins%1440)/60), m=totalMins%60;\n  if(d>=1)return h>0?d+'d '+h+'h left':d+'d left';\n  if(h>=1)return m>0?h+'h '+m+'m left':h+'h left';\n  return totalMins<=1?'< 1m left':totalMins+'m left';\n}\nfunction formatClipsCount(n){const c=Math.max(0,Math.floor(Number(n||0)));return c.toLocaleString()+(c===1?' clip':' clips')}\nfunction formatLicenseRemaining(lic){\n  const days=Number(lic.days||0);\n  if(days===0)return 'Lifetime';\n  if(!lic.activated_at&&!lic.expires_at)return days+(days===1?' day':' days')+' (not activated)';\n  return formatRemainingMs(lic.expires_at);\n}\nfunction formatResellerRemaining(rsl){\n  if(!rsl.expiresAt)return 'Lifetime';\n  return formatRemainingMs(rsl.expiresAt);\n}\nfunction buildCustomerKeyMessage(info){\n  const brand=(currentSite&&currentSite.brandName)||'Clip Downloader';\n  const dl=(currentSite&&currentSite.downloadUrl)||'';\n  const rem=formatLicenseRemaining({days:info.days,activated_at:info.activatedAt,expires_at:info.expiresAt});\n  const dur=Number(info.days||0)===0?'Lifetime':info.days+(Number(info.days)===1?' day':' days');\n  const maxD=Number(info.maxDevices||1);\n  const lines=[\n    info.isRegenerated?'Here is your replacement '+brand+' license key (your previous key has been deactivated):':'Your '+brand+' license key:',\n    'License Key: '+info.key,\n    'Plan: '+dur+' · '+maxD+(maxD===1?' Windows PC':' Windows PCs'),\n    'Time Remaining: '+rem+(info.expiresAt?' (expires '+date(info.expiresAt,'')+')':''),\n  ];\n  if(info.devicesCleared)lines.push('Device Slots: Cleared and ready to activate on your PC');\n  if(dl)lines.push('Windows Installer: '+dl);\n  return lines.join('\\n');\n}\nfunction buildResellerKeyMessage(info){\n  const brand=(currentSite&&currentSite.brandName)||'Clip Downloader';\n  const rem=formatResellerRemaining({expiresAt:info.expiresAt});\n  const lines=[\n    info.isRegenerated?'Here is your replacement '+brand+' Reseller Portal key (your previous RS- key has been deactivated):':'Your '+brand+' Reseller Portal access key:',\n    'Reseller Key: '+info.key,\n    'Points Remaining: '+Number(info.pointsRemaining||0)+' pts',\n    'Access Remaining: '+rem+(info.expiresAt?' (expires '+date(info.expiresAt,'')+')':''),\n  ];\n  return lines.join('\\n');\n}\nfunction renderResetRequests(){\n  const list=$('reset-list'), badge=$('pending-resets-badge'), stat=$('stat-resets');\n  if(!list)return;\n  const pendingCount=currentResets.filter(r=>r.status==='pending').length;\n  if(stat)stat.textContent=String(pendingCount);\n  if(badge){badge.textContent=pendingCount+' pending';badge.hidden=pendingCount===0}\n  list.replaceChildren();\n  if(!currentResets.length){\n    const empty=node('div',undefined,'empty');\n    empty.append(node('strong','No device reset requests'),node('span','When a user asks to switch PCs from inside Clip Downloader, their reason will appear here.'));\n    list.append(empty);\n    return;\n  }\n  const ordered=[...currentResets].sort((a,b)=>{const ap=a.status==='pending'?0:1,bp=b.status==='pending'?0:1;if(ap!==bp)return ap-bp;return String(b.created_at||'').localeCompare(String(a.created_at||''))});\n  for(const req of ordered){\n    const lic=currentLicenses.find(x=>x.id===req.license_id);\n    const item=node('article',undefined,'reset-item');\n    const top=node('div',undefined,'reset-top'), titleWrap=node('div'), heading=node('div',undefined,'license-heading');\n    const statusCls=req.status==='approved'?'enabled':req.status==='declined'?'disabled':'pending';\n    const statusLabel=req.status==='approved'?'Approved':req.status==='declined'?'Declined':'Pending';\n    heading.append(node('h3',(lic&&lic.label)||'Untitled license'),node('span',statusLabel,'badge '+statusCls));\n    titleWrap.append(heading,node('p','License: '+req.license_id+' · Device: '+req.device_id.slice(0,16)+'… · Requested '+dateTime(req.created_at,'recently'),'reset-meta'));\n    top.append(titleWrap);\n    item.append(top,node('div',req.reason,'reset-reason'));\n    if(req.status==='pending'){\n      const controls=node('div',undefined,'reset-controls');\n      const noteInput=document.createElement('input');noteInput.type='text';noteInput.maxLength=400;noteInput.placeholder='Optional reply shown to the user in the app';noteInput.setAttribute('aria-label','Optional reply for '+((lic&&lic.label)||req.license_id));\n      const approveBtn=button('Approve & reset devices','primary',async()=>{\n        approveBtn.disabled=true;declineBtn.disabled=true;\n        try{await call('resolve-reset',{requestId:req.id,decision:'approved',note:noteInput.value});await refresh();announce('Device reset approved. Devices cleared and user will be notified.')}\n        catch(e){announce(e.message,true);approveBtn.disabled=false;declineBtn.disabled=false}\n      });\n      const declineBtn=button('Decline','danger',async()=>{\n        approveBtn.disabled=true;declineBtn.disabled=true;\n        try{await call('resolve-reset',{requestId:req.id,decision:'declined',note:noteInput.value});await refresh();announce('Device reset request declined.')}\n        catch(e){announce(e.message,true);approveBtn.disabled=false;declineBtn.disabled=false}\n      });\n      controls.append(noteInput,approveBtn,declineBtn);\n      item.append(controls);\n    }else{\n      const summary='Resolved '+dateTime(req.resolved_at,'')+(req.admin_note?' · Reply: '+req.admin_note:'')+(req.notified?' · User notified':' · Waiting for user to open app');\n      item.append(node('p',summary,'reset-note'));\n    }\n    list.append(item);\n  }\n}\nfunction render(){\n  renderResetRequests();\n  $('stat-total').textContent=String(currentLicenses.length);$('stat-enabled').textContent=String(currentLicenses.filter(x=>!!x.enabled).length);$('stat-disabled').textContent=String(currentLicenses.filter(x=>!x.enabled).length);$('stat-devices').textContent=String(currentDevices.length);if($('stat-downloads'))$('stat-downloads').textContent=currentLicenses.reduce((sum,x)=>sum+Math.max(0,Number(x.download_count||0)),0).toLocaleString();\n  const validIds=new Set(currentLicenses.map(x=>x.id));for(const id of [...drafts.keys()]){if(!validIds.has(id))drafts.delete(id)}\n  const query=$('search').value.trim().toLowerCase();const list=$('licenses');list.replaceChildren();const matches=currentLicenses.filter(x=>(x.label+' '+x.id+' '+(x.license_key||'')).toLowerCase().includes(query));\n  if(!matches.length){const empty=node('div',undefined,'empty');empty.append(node('strong',query?'No matching licenses':'No licenses yet'),node('span',query?'Try a different label, key, or ID.':'Create your first license to give someone access.'));list.append(empty);updateSaveBar();return}\n  for(const license of matches){\n    const activated=currentDevices.filter(x=>x.license_id===license.id), status=getStatus(license), savedDraft=drafts.get(license.id), isDirty=!!savedDraft;\n    const article=node('article',undefined,isDirty?'license dirty':'license'), header=node('div',undefined,'license-header'), info=node('div'), heading=node('div',undefined,'license-heading');\n    const unsavedBadge=node('span','Unsaved','badge unsaved');unsavedBadge.hidden=!isDirty;\n    const ownerReseller=license.reseller_id?currentResellers.find(r=>r.id===license.reseller_id):null;\n    heading.append(node('h3',license.label||'Untitled license'),node('span',status[0],'badge '+status[1]),unsavedBadge);\n    const subParts=['ID: '+license.id];\n    if(license.reseller_id)subParts.push('Issued by reseller: '+(ownerReseller?ownerReseller.name:license.reseller_id)+(Number(license.points_cost||0)>0?' ('+license.points_cost+' pts)':''));\n    info.append(heading,node('p',subParts.join(' · '),'license-subtitle'));\n    const details=node('div',undefined,'license-details');const isOpen=expandedIds.has(license.id);details.hidden=!isOpen;\n    const editButton=button(isOpen?'Close':'Manage','secondary',()=>{details.hidden=!details.hidden;if(details.hidden)expandedIds.delete(license.id);else expandedIds.add(license.id);editButton.textContent=details.hidden?'Manage':'Close';editButton.setAttribute('aria-expanded',String(!details.hidden))});editButton.setAttribute('aria-expanded',String(isOpen));header.append(info,editButton);article.append(header);\n    const remainingLabel=formatLicenseRemaining(license);\n    const expiresLabel=date(license.expires_at,license.days?'On first activation':'Never');\n    const durationLabel=license.days?license.days+' days':'Unlimited';\n    const isJustRegen=lastRegenLicenseId===license.id;\n    const keyRow=node('div',undefined,isJustRegen?'saved-key-row just-regenerated':'saved-key-row'), keyWrap=node('div'), keyActions=node('div',undefined,'saved-key-actions');\n    keyWrap.append(node('span','License key','saved-key-label'));\n    if(license.license_key){\n      keyWrap.append(node('code',license.license_key,'saved-key-code'));\n      if(isJustRegen)keyWrap.append(node('span','Regenerated · '+remainingLabel,'regen-badge'));\n      keyActions.append(button('Copy key','secondary',()=>copyText(license.license_key,'License key')));\n      keyActions.append(button('Copy message','secondary',()=>copyText(buildCustomerKeyMessage({key:license.license_key,label:license.label,days:license.days,maxDevices:license.max_devices,activatedAt:license.activated_at,expiresAt:license.expires_at,isRegenerated:isJustRegen}),'Customer message')));\n    }else{\n      keyWrap.append(node('span','Old hash cannot be recovered — regenerate to issue a new key with time remaining intact','saved-key-empty'));\n    }\n    const regenBtn=button('Regenerate key','secondary',()=>{\n      if(pendingRegenLicenseId===license.id){pendingRegenLicenseId=null;pendingRegenClearDevices=false}\n      else{pendingRegenLicenseId=license.id;pendingRegenClearDevices=false}\n      render();\n    });\n    keyActions.append(regenBtn);\n    keyRow.append(keyWrap,keyActions);\n    article.append(keyRow);\n    if(pendingRegenLicenseId===license.id){\n      const confirmBox=node('div',undefined,'regen-confirm');\n      const topRow=node('div',undefined,'regen-confirm-top');\n      const msg=node('span');\n      msg.append(document.createTextNode('Regenerate lost/old key for '),node('strong',license.label||license.id),document.createTextNode('? Issues a fresh CD- key with all prior license details preserved and invalidates the old key immediately.'));\n      const confirmActions=node('div',undefined,'regen-confirm-actions');\n      const doRegen=button('Confirm regenerate','danger',async()=>{\n        doRegen.disabled=true;\n        try{\n          const clearDevices=activated.length>0&&pendingRegenClearDevices;\n          const res=await call('regenerate-key',{id:license.id,clearDevices});\n          pendingRegenLicenseId=null;\n          pendingRegenClearDevices=false;\n          lastRegenLicenseId=license.id;\n          newKey=res.key;\n          const preservedRem=formatLicenseRemaining({days:res.days,activated_at:res.activatedAt,expires_at:res.expiresAt});\n          newKeyMessage=buildCustomerKeyMessage({key:res.key,label:res.label,days:res.days,maxDevices:res.maxDevices,activatedAt:res.activatedAt,expiresAt:res.expiresAt,isRegenerated:true,devicesCleared:!!res.devicesCleared});\n          if($('newkey-title'))$('newkey-title').textContent='Regenerated license key · '+(license.label||license.id);\n          if($('newkey-desc'))$('newkey-desc').textContent='Old key invalidated · Preserved '+preservedRem+' · '+(res.devicesCleared?'Registered devices cleared (0 / '+res.maxDevices+')':'Devices kept ('+res.deviceCount+' / '+res.maxDevices+')')+' · Saved preferences intact.';\n          $('newkey').textContent=newKey;\n          $('newkey-panel').hidden=false;\n          await refresh();\n          announce('New license key generated · Preserved '+preservedRem+(res.devicesCleared?' (devices cleared).':'.'));\n        }catch(e){announce(e.message,true);doRegen.disabled=false}\n      });\n      const cancelRegen=button('Cancel','secondary',()=>{pendingRegenLicenseId=null;pendingRegenClearDevices=false;render()});\n      confirmActions.append(doRegen,cancelRegen);\n      topRow.append(msg,confirmActions);\n      const detailsBar=node('div',undefined,'regen-details');\n      for(const pair of [['Time remaining',remainingLabel],['Expires',expiresLabel],['Devices',activated.length+' / '+license.max_devices],['Clips downloaded',formatClipsCount(license.download_count)],['Duration',durationLabel],['Status',status[0]],['App settings','Preserved']]){\n        const item=node('span');item.append(document.createTextNode(pair[0]+': '),node('strong',pair[1]));detailsBar.append(item);\n      }\n      confirmBox.append(topRow,detailsBar);\n      if(activated.length>0){\n        const optLabel=node('label',undefined,'regen-option');\n        const optCheck=document.createElement('input');optCheck.type='checkbox';optCheck.checked=pendingRegenClearDevices;\n        optCheck.addEventListener('change',()=>{pendingRegenClearDevices=optCheck.checked});\n        optLabel.append(optCheck,document.createTextNode('Also clear '+activated.length+' registered '+(activated.length===1?'device':'devices')+' (check this only if the user replaced/formatted their PC)'));\n        confirmBox.append(optLabel);\n      }\n      article.append(confirmBox);\n    }\n    const clipsCountLabel=formatClipsCount(license.download_count)+(license.last_download_at?' · last '+date(license.last_download_at,''):'');\n    const stats=node('div',undefined,'license-stats');for(const pair of [['Time remaining',remainingLabel],['Devices',activated.length+' / '+license.max_devices],['Clips downloaded',clipsCountLabel],['Duration',durationLabel],['Expires',expiresLabel]]){const x=node('span');x.append(document.createTextNode(pair[0]+' '),node('strong',pair[1]));stats.append(x)}article.append(stats);\n    const grid=node('div',undefined,'edit-grid');\n    const max=document.createElement('input');max.type='number';max.min='1';max.max='10000';max.value=savedDraft?savedDraft.maxDevices:String(license.max_devices);max.required=true;\n    const days=document.createElement('input');days.type='number';days.min='0';days.max='36500';days.value=savedDraft?savedDraft.days:String(license.days);days.required=true;\n    const reason=document.createElement('textarea');reason.maxLength=400;reason.value=savedDraft?savedDraft.message:(license.message||'');reason.placeholder='Message shown when disabled';\n    const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=savedDraft?savedDraft.enabled:!!license.enabled;\n    const syncDraft=()=>{\n      const next={maxDevices:max.value,days:days.value,message:reason.value,enabled:enabled.checked};\n      const dirty=isDraftDirty(license,next);\n      if(dirty)drafts.set(license.id,next);else drafts.delete(license.id);\n      article.classList.toggle('dirty',dirty);\n      unsavedBadge.hidden=!dirty;\n      updateSaveBar();\n    };\n    max.addEventListener('input',syncDraft);days.addEventListener('input',syncDraft);reason.addEventListener('input',syncDraft);enabled.addEventListener('change',syncDraft);\n    grid.append(field('Device limit',max),field('Duration in days · 0 is unlimited',days),field('Message when disabled',reason,'reason'),field('License enabled',enabled,'switch-label'));details.append(grid);\n    const recoveryBox=node('div',undefined,'recovery-box'), recoveryCopy=node('div');\n    recoveryCopy.append(node('h4','Lost key recovery'),node('p','Generate a replacement CD- key while keeping prior license details intact: '+remainingLabel+', '+activated.length+'/'+license.max_devices+' devices, '+durationLabel+', and synced app preferences.'));\n    const manageRegenBtn=button('Regenerate key','secondary',()=>{\n      pendingRegenLicenseId=license.id;\n      pendingRegenClearDevices=false;\n      render();\n    });\n    recoveryBox.append(recoveryCopy,manageRegenBtn);\n    details.append(recoveryBox);\n    details.append(node('h4','Registered devices','devices-title'));\n    if(!activated.length)details.append(node('p','No devices have activated this key.','license-subtitle'));\n    for(const d of activated){const row=node('div',undefined,'device'),data=node('div');data.append(node('strong','Device '+d.device_id),node('p','Last IP: '+(d.last_ip||'Unavailable')+' · Last seen: '+date(d.last_seen,'Unknown')));const remove=button('Remove device','danger',async()=>{if(!confirm('Remove this device? It will need an available slot to activate again.'))return;remove.disabled=true;try{await call('remove-device',{id:license.id,deviceId:d.device_id});await refresh();announce('Device removed.')}catch(e){announce(e.message,true)}finally{remove.disabled=false}});row.append(data,remove);details.append(row)}article.append(details);list.append(article)\n  }\n  updateSaveBar();\n  renderResellers();\n}\nfunction renderPointsEditor(){\n  if(!currentPointsConfig||!$('pts-7'))return;\n  $('pts-7').value=String(currentPointsConfig.tier7Days??3);\n  $('pts-30').value=String(currentPointsConfig.tier30Days??10);\n  $('pts-90').value=String(currentPointsConfig.tier90Days??25);\n  $('pts-180').value=String(currentPointsConfig.tier180Days??45);\n  $('pts-365').value=String(currentPointsConfig.tier365Days??80);\n  $('pts-lifetime').value=String(currentPointsConfig.lifetimePoints??150);\n  $('pts-extra-pct').value=String(currentPointsConfig.extraDevicePercent??50);\n  if($('points-updated-note')){\n    const p30=Number(currentPointsConfig.tier30Days??10);\n    const pct=Number(currentPointsConfig.extraDevicePercent??50);\n    const extra30=pct>0?Math.max(1,Math.ceil(p30*pct/100)):0;\n    $('points-updated-note').textContent=(currentPointsConfig.updatedAt?'Updated '+dateTime(currentPointsConfig.updatedAt,'just now')+' · ':'')+'30d 1 PC = '+p30+' pts · 30d 2 PCs = '+(p30+extra30)+' pts · Lifetime 1 PC = '+Number(currentPointsConfig.lifetimePoints??150)+' pts';\n  }\n}\nfunction renderResellers(){\n  renderPointsEditor();\n  const list=$('resellers-list');\n  if(!list)return;\n  const activeCount=currentResellers.filter(r=>r.enabled&&(!r.expiresAt||Date.parse(r.expiresAt)>Date.now())).length;\n  const remainingSum=currentResellers.reduce((sum,r)=>sum+Math.max(0,Number(r.pointsRemaining??r.creditsRemaining??0)),0);\n  const spentSum=currentResellers.reduce((sum,r)=>sum+Number(r.pointsUsed??r.creditsUsed??0),0);\n  if($('stat-resellers-total'))$('stat-resellers-total').textContent=String(currentResellers.length);\n  if($('stat-resellers-active'))$('stat-resellers-active').textContent=String(activeCount);\n  if($('stat-resellers-remaining'))$('stat-resellers-remaining').textContent=remainingSum.toLocaleString()+' pts';\n  if($('stat-resellers-issued'))$('stat-resellers-issued').textContent=spentSum.toLocaleString()+' pts';\n  list.replaceChildren();\n  if(!currentResellers.length){\n    const empty=node('div',undefined,'empty');\n    empty.append(node('strong','No resellers yet'),node('span','Create a reseller account to issue a separate RS- reseller license with its own points balance.'));\n    list.append(empty);\n    return;\n  }\n  for(const rsl of currentResellers){\n    const ptsTotal=Number(rsl.pointsTotal??rsl.creditsTotal??0);\n    const ptsUsed=Number(rsl.pointsUsed??rsl.creditsUsed??0);\n    const ptsRemaining=Math.max(0,Number(rsl.pointsRemaining??rsl.creditsRemaining??(ptsTotal-ptsUsed)));\n    const isExpired=rsl.expiresAt&&Date.parse(rsl.expiresAt)<=Date.now();\n    const statusText=!rsl.enabled?'Disabled':isExpired?'Expired':'Active';\n    const statusCls=!rsl.enabled?'disabled':isExpired?'expired':'enabled';\n    const article=node('article',undefined,'license');\n    const header=node('div',undefined,'license-header');\n    const info=node('div');\n    const heading=node('div',undefined,'license-heading');\n    heading.append(node('h3',rsl.name),node('span',statusText,'badge '+statusCls));\n    info.append(heading,node('p','ID: '+rsl.id+(rsl.contact?' · '+rsl.contact:'')+' · Key v'+rsl.keyVersion,'license-subtitle'));\n    const details=node('div',undefined,'license-details');\n    const isOpen=expandedResellerIds.has(rsl.id);\n    details.hidden=!isOpen;\n    const toggleBtn=button(isOpen?'Close':'Manage','secondary',()=>{\n      details.hidden=!details.hidden;\n      if(details.hidden)expandedResellerIds.delete(rsl.id);else expandedResellerIds.add(rsl.id);\n      toggleBtn.textContent=details.hidden?'Manage':'Close';\n      toggleBtn.setAttribute('aria-expanded',String(!details.hidden));\n    });\n    toggleBtn.setAttribute('aria-expanded',String(isOpen));\n    header.append(info,toggleBtn);\n    article.append(header);\n    const rslRemaining=formatResellerRemaining(rsl);\n    const policyLabel=(rsl.allowLifetime?'Up to '+rsl.maxDaysPerKey+'d + Lifetime':'Up to '+rsl.maxDaysPerKey+'d')+' · '+rsl.maxDevicesPerKey+' devices max';\n    const isJustRegenRsl=lastRegenResellerId===rsl.id;\n    const rslKeyRow=node('div',undefined,isJustRegenRsl?'saved-key-row reseller-saved-key just-regenerated':'saved-key-row reseller-saved-key'), rslKeyWrap=node('div'), rslKeyActions=node('div',undefined,'saved-key-actions');\n    rslKeyWrap.append(node('span','Reseller key','saved-key-label'));\n    if(rsl.licenseKey){\n      rslKeyWrap.append(node('code',rsl.licenseKey,'saved-key-code'));\n      if(isJustRegenRsl)rslKeyWrap.append(node('span','Regenerated · '+rslRemaining,'regen-badge'));\n      rslKeyActions.append(button('Copy RS- key','secondary',()=>copyText(rsl.licenseKey,'Reseller key')));\n      rslKeyActions.append(button('Copy message','secondary',()=>copyText(buildResellerKeyMessage({key:rsl.licenseKey,name:rsl.name,days:rsl.days,expiresAt:rsl.expiresAt,pointsRemaining:ptsRemaining,isRegenerated:isJustRegenRsl}),'Partner message')));\n    }else{\n      rslKeyWrap.append(node('span','Old hash cannot be recovered — regenerate to issue a saved RS- key','saved-key-empty'));\n    }\n    rslKeyActions.append(button('Regenerate RS- key','secondary',()=>{\n      pendingRegenResellerId=pendingRegenResellerId===rsl.id?null:rsl.id;\n      renderResellers();\n    }));\n    rslKeyRow.append(rslKeyWrap,rslKeyActions);\n    article.append(rslKeyRow);\n    if(pendingRegenResellerId===rsl.id){\n      const confirmBox=node('div',undefined,'regen-confirm');\n      const topRow=node('div',undefined,'regen-confirm-top');\n      const msg=node('span');\n      msg.append(document.createTextNode('Regenerate lost/old RS- key for '),node('strong',rsl.name),document.createTextNode('? Keeps all prior reseller settings intact and logs out previous portal sessions immediately.'));\n      const confirmActions=node('div',undefined,'regen-confirm-actions');\n      const doRotate=button('Confirm regenerate','danger',async()=>{\n        doRotate.disabled=true;\n        try{\n          const res=await call('resellers-rotate-key',{id:rsl.id});\n          pendingRegenResellerId=null;\n          lastRegenResellerId=rsl.id;\n          newResellerKey=res.key;\n          const preservedRslRem=formatResellerRemaining({expiresAt:res.expiresAt});\n          newResellerMessage=buildResellerKeyMessage({key:res.key,name:res.name||rsl.name,days:res.days,expiresAt:res.expiresAt,pointsRemaining:res.pointsRemaining??ptsRemaining,isRegenerated:true});\n          if($('new-reseller-key-title'))$('new-reseller-key-title').textContent='Regenerated reseller key · '+rsl.name;\n          if($('new-reseller-key-desc'))$('new-reseller-key-desc').textContent='Old RS- key invalidated · Preserved '+preservedRslRem+' · Points balance unchanged ('+(res.pointsRemaining??ptsRemaining)+' pts) · Key policy unchanged.';\n          $('new-reseller-key').textContent=newResellerKey;\n          $('new-reseller-key-panel').hidden=false;\n          await refresh();\n          announce('New RS- key generated for '+rsl.name+' · Preserved '+preservedRslRem+'.');\n        }catch(e){announce(e.message,true);doRotate.disabled=false}\n      });\n      const cancelRotate=button('Cancel','secondary',()=>{pendingRegenResellerId=null;renderResellers()});\n      confirmActions.append(doRotate,cancelRotate);\n      topRow.append(msg,confirmActions);\n      const detailsBar=node('div',undefined,'regen-details');\n      for(const pair of [['Time remaining',rslRemaining],['Expires',date(rsl.expiresAt,'Never')],['Points left',ptsRemaining+' pts ('+ptsUsed+'/'+ptsTotal+' spent)'],['Policy',policyLabel],['Status',statusText]]){\n        const item=node('span');item.append(document.createTextNode(pair[0]+': '),node('strong',pair[1]));detailsBar.append(item);\n      }\n      confirmBox.append(topRow,detailsBar);\n      article.append(confirmBox);\n    }\n    const rslClips=currentLicenses.filter(x=>x.reseller_id===rsl.id).reduce((sum,x)=>sum+Math.max(0,Number(x.download_count||0)),0);\n    const stats=node('div',undefined,'license-stats');\n    for(const pair of [['Time remaining',rslRemaining],['Points',ptsRemaining+' pts left ('+ptsUsed+' / '+ptsTotal+' spent)'],['Clips downloaded',formatClipsCount(rslClips)],['Key policy',policyLabel],['Expires',date(rsl.expiresAt,'Never')]]){\n      const x=node('span');x.append(document.createTextNode(pair[0]+' '),node('strong',pair[1]));stats.append(x);\n    }\n    article.append(stats);\n    const grid=node('div',undefined,'site-grid');\n    const nameIn=document.createElement('input');nameIn.maxLength=80;nameIn.value=rsl.name;\n    const contactIn=document.createElement('input');contactIn.maxLength=120;contactIn.value=rsl.contact||'';\n    const pointsIn=document.createElement('input');pointsIn.type='number';pointsIn.min=String(ptsUsed);pointsIn.max='1000000';pointsIn.value=String(ptsTotal);\n    const maxDaysIn=document.createElement('input');maxDaysIn.type='number';maxDaysIn.min='1';maxDaysIn.max='36500';maxDaysIn.value=String(rsl.maxDaysPerKey);\n    const maxDevIn=document.createElement('input');maxDevIn.type='number';maxDevIn.min='1';maxDevIn.max='1000';maxDevIn.value=String(rsl.maxDevicesPerKey);\n    const daysIn=document.createElement('input');daysIn.type='number';daysIn.min='0';daysIn.max='36500';daysIn.value=String(rsl.days);\n    const msgIn=document.createElement('input');msgIn.maxLength=400;msgIn.placeholder='Optional message shown when disabled';msgIn.value=rsl.message||'';\n    const lifeIn=document.createElement('input');lifeIn.type='checkbox';lifeIn.checked=!!rsl.allowLifetime;\n    const enabledIn=document.createElement('input');enabledIn.type='checkbox';enabledIn.checked=!!rsl.enabled;\n    grid.append(\n      field('Reseller name',nameIn),\n      field('Contact',contactIn),\n      field('Total points (min '+ptsUsed+' spent)',pointsIn),\n      field('Max days / customer key',maxDaysIn),\n      field('Max devices / customer key',maxDevIn),\n      field('Reseller access days (0 = never)',daysIn),\n      field('Disabled message',msgIn,'span-3'),\n      field('Allow lifetime customer keys',lifeIn,'switch-label'),\n      field('Reseller license enabled',enabledIn,'switch-label')\n    );\n    const actions=node('div',undefined,'details-actions');\n    const saveBtn=button('Save reseller','primary',async()=>{\n      saveBtn.disabled=true;\n      try{\n        await call('resellers-edit',{id:rsl.id,name:nameIn.value,contact:contactIn.value,pointsTotal:Number(pointsIn.value),maxDaysPerKey:Number(maxDaysIn.value),allowLifetime:lifeIn.checked,maxDevicesPerKey:Number(maxDevIn.value),days:Number(daysIn.value),enabled:enabledIn.checked,message:msgIn.value});\n        await refresh();\n        announce('Reseller settings saved.');\n      }catch(e){announce(e.message,true)}finally{saveBtn.disabled=false}\n    });\n    const rotateBtn=button('Regenerate RS- key','danger',()=>{\n      pendingRegenResellerId=rsl.id;\n      renderResellers();\n    });\n    actions.append(saveBtn,rotateBtn);\n    details.append(grid,actions);\n    article.append(details);\n    list.append(article);\n  }\n}\nfunction renderSiteEditor(){\n  if(!currentSite||!$('plan-editor-list'))return;\n  const sel=$('site-currency');\n  if(sel&&sel.options.length!==supportedCurrencies.length){\n    sel.replaceChildren();\n    for(const code of supportedCurrencies){const opt=document.createElement('option');opt.value=code;opt.textContent=code;sel.append(opt)}\n  }\n  $('site-brand').value=currentSite.brandName||'';\n  $('site-version').value=currentSite.releaseVersion||'';\n  $('site-currency').value=currentSite.baseCurrency||'USD';\n  $('site-hero-title').value=currentSite.heroTitle||'';\n  $('site-download-label').value=currentSite.downloadLabel||'';\n  $('site-hero-subtitle').value=currentSite.heroSubtitle||'';\n  $('site-download-url').value=currentSite.downloadUrl||'';\n  $('site-purchase-url').value=currentSite.purchaseUrl||'';\n  $('site-support-note').value=currentSite.supportNote||'';\n  if($('site-updated-note'))$('site-updated-note').textContent=currentSite.updatedAt?'Last synced '+dateTime(currentSite.updatedAt,'just now')+' · Public endpoint /api/public/site':'Using default website settings · Click Save & sync to publish';\n  setSiteDirty(false);\n  renderPlanCards();\n  renderReferralEditor();\n}\nfunction renderReferralEditor(){\n  if(!currentReferral||!$('ref-starter'))return;\n  $('ref-starter').value=String(currentReferral.starterClips??2);\n  $('ref-referrer-reward').value=String(currentReferral.referrerRewardClips??5);\n  $('ref-referee-reward').value=String(currentReferral.refereeRewardClips??3);\n  $('ref-max-referrals').value=String(currentReferral.maxReferralsPerAccount??50);\n  $('ref-enabled').checked=!!currentReferral.enabled;\n  if($('ref-stats-summary')&&currentReferralSummary){\n    $('ref-stats-summary').textContent=currentReferralSummary.totalAccounts+' devices · '+currentReferralSummary.totalClaims+' referrals · '+currentReferralSummary.totalUsed+' free clips used';\n  }\n  setReferralDirty(false);\n}\nfunction renderPlanCards(){\n  const wrap=$('plan-editor-list');\n  if(!wrap||!currentSite)return;\n  wrap.replaceChildren();\n  const plans=currentSite.plans||[];\n  plans.forEach((plan,index)=>{\n    const card=node('article',undefined,'plan-editor-card');\n    const head=node('div',undefined,'plan-editor-head');\n    head.append(node('h3','Plan '+(index+1)+' · '+(plan.name||'Untitled')));\n    if(plans.length>1){\n      head.append(button('Remove plan','danger',()=>{currentSite.plans.splice(index,1);setSiteDirty(true);renderPlanCards()}));\n    }\n    const grid=node('div',undefined,'plan-editor-grid');\n    const nameIn=document.createElement('input');nameIn.maxLength=60;nameIn.value=plan.name||'';nameIn.addEventListener('input',()=>{plan.name=nameIn.value;head.firstChild.textContent='Plan '+(index+1)+' · '+(plan.name||'Untitled');setSiteDirty(true)});\n    const tagIn=document.createElement('input');tagIn.maxLength=140;tagIn.value=plan.tagline||'';tagIn.addEventListener('input',()=>{plan.tagline=tagIn.value;setSiteDirty(true)});\n    const priceIn=document.createElement('input');priceIn.type='number';priceIn.min='0';priceIn.max='100000';priceIn.step='0.01';priceIn.value=String(plan.price??0);priceIn.addEventListener('input',()=>{plan.price=Number(priceIn.value);setSiteDirty(true)});\n    const daysIn=document.createElement('input');daysIn.type='number';daysIn.min='0';daysIn.max='36500';daysIn.step='1';daysIn.value=String(plan.days??30);daysIn.addEventListener('input',()=>{plan.days=Number(daysIn.value);setSiteDirty(true)});\n    const devIn=document.createElement('input');devIn.type='number';devIn.min='1';devIn.max='10000';devIn.step='1';devIn.value=String(plan.maxDevices??1);devIn.addEventListener('input',()=>{plan.maxDevices=Number(devIn.value);setSiteDirty(true)});\n    const popIn=document.createElement('input');popIn.type='checkbox';popIn.checked=!!plan.popular;popIn.addEventListener('change',()=>{plan.popular=popIn.checked;setSiteDirty(true)});\n    const ctaIn=document.createElement('input');ctaIn.maxLength=50;ctaIn.value=plan.ctaLabel||'';ctaIn.addEventListener('input',()=>{plan.ctaLabel=ctaIn.value;setSiteDirty(true)});\n    const urlIn=document.createElement('input');urlIn.maxLength=400;urlIn.placeholder='Optional checkout URL (overrides default)';urlIn.value=plan.ctaUrl||'';urlIn.addEventListener('input',()=>{plan.ctaUrl=urlIn.value;setSiteDirty(true)});\n    const featIn=document.createElement('textarea');featIn.rows=3;featIn.placeholder='One feature per line';featIn.value=(plan.features||[]).join('\\n');featIn.addEventListener('input',()=>{plan.features=featIn.value.split('\\n').map(s=>s.trim()).filter(Boolean);setSiteDirty(true)});\n    grid.append(\n      field('Plan name',nameIn,'span-2'),\n      field('Short tagline',tagIn,'span-2'),\n      field('Price ('+(currentSite.baseCurrency||'USD')+')',priceIn),\n      field('Duration days (0 = Lifetime)',daysIn),\n      field('Device limit',devIn),\n      field('Highlight as most popular',popIn,'switch-label'),\n      field('Button text',ctaIn,'span-2'),\n      field('Checkout / buy link',urlIn,'span-2'),\n      field('Included features (one per line)',featIn,'span-4')\n    );\n    card.append(head,grid);\n    wrap.append(card);\n  });\n}\nfunction readSiteFieldsIntoState(){\n  if(!currentSite)return null;\n  return {\n    brandName:$('site-brand').value.trim(),\n    tagline:currentSite.tagline||'Fast, private video downloads for Windows.',\n    releaseVersion:$('site-version').value.trim(),\n    baseCurrency:$('site-currency').value,\n    heroTitle:$('site-hero-title').value.trim(),\n    downloadLabel:$('site-download-label').value.trim(),\n    heroSubtitle:$('site-hero-subtitle').value.trim(),\n    downloadUrl:$('site-download-url').value.trim(),\n    purchaseUrl:$('site-purchase-url').value.trim(),\n    supportNote:$('site-support-note').value.trim(),\n    plans:(currentSite.plans||[]).map((p,i)=>({\n      id:p.id||('plan-'+(i+1)),\n      name:String(p.name||'').trim(),\n      tagline:String(p.tagline||'').trim(),\n      price:Number(p.price),\n      days:Number(p.days),\n      maxDevices:Number(p.maxDevices),\n      popular:!!p.popular,\n      ctaLabel:String(p.ctaLabel||'Get License').trim(),\n      ctaUrl:String(p.ctaUrl||'').trim(),\n      features:Array.isArray(p.features)?p.features.map(f=>String(f).trim()).filter(Boolean):[],\n    })),\n  };\n}\nlet liveSyncInFlight=false, lastLiveSyncAt=0;\nasync function refreshLicensesOnly(){\n  const result=await call('list');\n  if(!Array.isArray(result.licenses)||!Array.isArray(result.devices))throw Error('The server returned an unexpected response.');\n  currentLicenses=result.licenses;currentDevices=result.devices;currentResets=Array.isArray(result.resetRequests)?result.resetRequests:[];currentResellers=Array.isArray(result.resellers)?result.resellers:[];if(result.pointsConfig)currentPointsConfig=result.pointsConfig;\n  lastLiveSyncAt=Date.now();\n  render();\n}\nfunction canSilentLiveSync(){\n  if($('manage').hidden||document.hidden||liveSyncInFlight)return false;\n  if(drafts.size>0||savingAll||savingPoints||pendingRegenLicenseId||pendingRegenResellerId)return false;\n  if($('create-panel')&&!$('create-panel').hidden)return false;\n  if($('create-reseller-panel')&&!$('create-reseller-panel').hidden)return false;\n  if(expandedIds.size>0||expandedResellerIds.size>0)return false;\n  const active=document.activeElement;\n  if(active&&(active.tagName==='INPUT'||active.tagName==='TEXTAREA'||active.tagName==='SELECT')&&active.id!=='search')return false;\n  return true;\n}\nasync function silentLiveSync(force){\n  if(!canSilentLiveSync())return;\n  if(!force&&Date.now()-lastLiveSyncAt<5000)return;\n  liveSyncInFlight=true;\n  try{await refreshLicensesOnly()}catch{}finally{liveSyncInFlight=false}\n}\nasync function refresh(){\n  const result=await call('list');\n  if(!Array.isArray(result.licenses)||!Array.isArray(result.devices))throw Error('The server returned an unexpected response.');\n  currentLicenses=result.licenses;currentDevices=result.devices;currentResets=Array.isArray(result.resetRequests)?result.resetRequests:[];currentResellers=Array.isArray(result.resellers)?result.resellers:[];if(result.pointsConfig)currentPointsConfig=result.pointsConfig;\n  lastLiveSyncAt=Date.now();\n  const siteRes=await call('site-get');\n  if(siteRes&&siteRes.config){\n    currentSite=siteRes.config;\n    if(siteRes.referralConfig)currentReferral=siteRes.referralConfig;\n    if(siteRes.referralSummary)currentReferralSummary=siteRes.referralSummary;\n    if(Array.isArray(siteRes.currencies)&&siteRes.currencies.length)supportedCurrencies=siteRes.currencies;\n    renderSiteEditor();\n  }\n  render();\n}\n$('save-all').addEventListener('click',async()=>{\n  if(!drafts.size||savingAll)return;\n  const edits=[];let disablingCount=0;\n  for(const [id,draft] of drafts.entries()){\n    const license=currentLicenses.find(x=>x.id===id);\n    if(!license)continue;\n    const maxNum=Number(draft.maxDevices), daysNum=Number(draft.days);\n    const label=license.label||license.id;\n    if(draft.maxDevices===''||!Number.isInteger(maxNum)||maxNum<1||maxNum>10000){announce('Enter a device limit between 1 and 10000 for '+label+'.',true);return}\n    if(draft.days===''||!Number.isInteger(daysNum)||daysNum<0||daysNum>36500){announce('Enter duration days between 0 and 36500 for '+label+'.',true);return}\n    if(license.enabled&&!draft.enabled)disablingCount++;\n    edits.push({id,enabled:draft.enabled,message:draft.message,maxDevices:maxNum,days:daysNum});\n  }\n  if(!edits.length){clearDrafts();return}\n  if(disablingCount>0&&!confirm(disablingCount===1?'Disable 1 license? Its disabled message will appear when its users next open the app.':'Disable '+disablingCount+' licenses? Their disabled messages will appear when their users next open the app.'))return;\n  savingAll=true;updateSaveBar();\n  try{\n    await call('edit-batch',{edits});\n    drafts.clear();\n    await refresh();\n    announce(edits.length===1?'Saved 1 license change.':'Saved '+edits.length+' license changes.');\n  }catch(e){\n    announce(e.message,true);\n  }finally{\n    savingAll=false;updateSaveBar();\n  }\n});\n$('discard-all').addEventListener('click',()=>{if(!drafts.size)return;drafts.clear();render();announce('Unsaved changes discarded.')});\n$('login').addEventListener('submit',async event=>{event.preventDefault();const submit=$('sign-in'),password=$('token').value;submit.disabled=true;submit.textContent='Signing in…';try{await call('login',{password,remember:$('remember').checked});$('token').value='';await refresh();showDashboard();announce('Signed in.')}catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Sign in'}});\n$('toggle-password').addEventListener('click',()=>{const show=$('token').type==='password';$('token').type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show';$('toggle-password').setAttribute('aria-label',show?'Hide password':'Show password');$('toggle-password').setAttribute('aria-pressed',String(show))});\n$('logout').addEventListener('click',async()=>{if((drafts.size||siteDirty||referralDirty)&&!confirm('You have unsaved changes. Sign out and discard them?'))return;try{await call('logout')}catch(e){announce(e.message,true);return}newKey='';newResellerKey='';$('newkey').textContent='';$('newkey-panel').hidden=true;if($('new-reseller-key'))$('new-reseller-key').textContent='';if($('new-reseller-key-panel'))$('new-reseller-key-panel').hidden=true;showLogin();announce('Signed out.')});\n$('new-license').addEventListener('click',()=>{$('create-panel').hidden=false;$('label').focus()});$('cancel-create').addEventListener('click',()=>{$('create-panel').hidden=true});\n$('create').addEventListener('submit',async event=>{event.preventDefault();const submit=$('create-submit');submit.disabled=true;submit.textContent='Generating…';try{const maxDevices=Number($('max').value), days=Number($('days').value), label=$('label').value;const result=await call('create',{label,maxDevices,days});newKey=result.key;lastRegenLicenseId=null;newKeyMessage=buildCustomerKeyMessage({key:result.key,label,days,maxDevices,activatedAt:null,expiresAt:null,isRegenerated:false});if($('newkey-title'))$('newkey-title').textContent='Your new license key';if($('newkey-desc'))$('newkey-desc').textContent='Copy this key now or anytime later from the user’s license card below.';$('newkey').textContent=newKey;$('newkey-panel').hidden=false;$('create-panel').hidden=true;$('label').value='';try{await refresh()}catch(e){announce('Key created, but the license list could not refresh. Copy your key now.',true);return}announce('Key created and saved on the license card below.')}catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Generate key'}});\n$('copy-key').addEventListener('click',()=>{if(newKey)copyText(newKey,'License key')});\nif($('copy-key-msg'))$('copy-key-msg').addEventListener('click',()=>{if(newKeyMessage||newKey)copyText(newKeyMessage||newKey,'Customer message')});\n$('dismiss-key').addEventListener('click',()=>{newKey='';newKeyMessage='';$('newkey').textContent='';$('newkey-panel').hidden=true});$('search').addEventListener('input',render);$('refresh').addEventListener('click',async()=>{if(drafts.size&&!confirm('Refreshing will discard your unsaved changes. Continue?'))return;const b=$('refresh');b.disabled=true;try{drafts.clear();await refresh();announce('Licenses refreshed.')}catch(e){announce(e.message,true)}finally{b.disabled=false}});\nif($('new-reseller'))$('new-reseller').addEventListener('click',()=>{$('create-reseller-panel').hidden=false;$('rsl-name').focus()});\nif($('cancel-create-reseller'))$('cancel-create-reseller').addEventListener('click',()=>{$('create-reseller-panel').hidden=true});\nif($('create-reseller-form'))$('create-reseller-form').addEventListener('submit',async event=>{\n  event.preventDefault();\n  const submit=$('create-reseller-submit');submit.disabled=true;submit.textContent='Generating…';\n  try{\n    const result=await call('resellers-create',{name:$('rsl-name').value,contact:$('rsl-contact').value,pointsTotal:Number($('rsl-credits').value),maxDaysPerKey:Number($('rsl-max-days').value),allowLifetime:$('rsl-allow-lifetime').checked,maxDevicesPerKey:Number($('rsl-max-devices').value),days:Number($('rsl-days').value)});\n    newResellerKey=result.key;\n    lastRegenResellerId=null;\n    newResellerMessage=buildResellerKeyMessage({key:result.key,name:result.reseller?.name||$('rsl-name').value,days:result.reseller?.days||0,expiresAt:result.reseller?.expiresAt||null,pointsRemaining:result.reseller?.pointsRemaining??Number($('rsl-credits').value),isRegenerated:false});\n    if($('new-reseller-key-title'))$('new-reseller-key-title').textContent='New reseller access license (RS-)';\n    if($('new-reseller-key-desc'))$('new-reseller-key-desc').textContent='Send this separate reseller key to your partner for the Reseller Portal. It also remains saved on their reseller card below.';\n    $('new-reseller-key').textContent=newResellerKey;\n    $('new-reseller-key-panel').hidden=false;\n    $('create-reseller-panel').hidden=true;\n    $('rsl-name').value='';$('rsl-contact').value='';\n    await refresh();\n    announce('Reseller license created and saved on the reseller card below.');\n  }catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Generate reseller key'}\n});\nif($('save-reseller-points'))$('save-reseller-points').addEventListener('click',async()=>{\n  if(savingPoints)return;\n  const btn=$('save-reseller-points');\n  savingPoints=true;btn.disabled=true;btn.textContent='Saving…';\n  try{\n    const res=await call('reseller-points-save',{config:{\n      tier7Days:Number($('pts-7').value),\n      tier30Days:Number($('pts-30').value),\n      tier90Days:Number($('pts-90').value),\n      tier180Days:Number($('pts-180').value),\n      tier365Days:Number($('pts-365').value),\n      lifetimePoints:Number($('pts-lifetime').value),\n      extraDevicePercent:Number($('pts-extra-pct').value),\n    }});\n    currentPointsConfig=res.pointsConfig;\n    renderPointsEditor();\n    announce('Reseller points pricing saved.');\n  }catch(e){announce(e.message,true)}finally{savingPoints=false;btn.disabled=false;btn.textContent='Save points pricing'}\n});\nif($('copy-reseller-key'))$('copy-reseller-key').addEventListener('click',()=>{if(newResellerKey)copyText(newResellerKey,'Reseller key')});\nif($('copy-reseller-msg'))$('copy-reseller-msg').addEventListener('click',()=>{if(newResellerMessage||newResellerKey)copyText(newResellerMessage||newResellerKey,'Partner message')});\nif($('dismiss-reseller-key'))$('dismiss-reseller-key').addEventListener('click',()=>{newResellerKey='';newResellerMessage='';$('new-reseller-key').textContent='';$('new-reseller-key-panel').hidden=true});\nif($('refresh-resellers'))$('refresh-resellers').addEventListener('click',async()=>{const b=$('refresh-resellers');b.disabled=true;try{await refresh();announce('Resellers refreshed.')}catch(e){announce(e.message,true)}finally{b.disabled=false}});\nif($('tab-licenses'))$('tab-licenses').addEventListener('click',()=>setAdminTab('licenses'));\nif($('tab-resellers'))$('tab-resellers').addEventListener('click',()=>setAdminTab('resellers'));\nif($('tab-website'))$('tab-website').addEventListener('click',()=>setAdminTab('website'));\nfor(const id of ['site-brand','site-version','site-hero-title','site-download-label','site-hero-subtitle','site-download-url','site-purchase-url','site-support-note']){\n  if($(id))$(id).addEventListener('input',()=>setSiteDirty(true));\n}\nif($('site-currency'))$('site-currency').addEventListener('change',()=>{if(currentSite){currentSite.baseCurrency=$('site-currency').value;setSiteDirty(true);renderPlanCards()}});\nfor(const id of ['ref-starter','ref-referrer-reward','ref-referee-reward','ref-max-referrals']){\n  if($(id))$(id).addEventListener('input',()=>setReferralDirty(true));\n}\nif($('ref-enabled'))$('ref-enabled').addEventListener('change',()=>setReferralDirty(true));\nif($('add-plan'))$('add-plan').addEventListener('click',()=>{\n  if(!currentSite)return;\n  if((currentSite.plans||[]).length>=6){announce('You can publish up to 6 pricing plans.',true);return}\n  currentSite.plans.push({id:'plan-'+(currentSite.plans.length+1),name:'New Plan',tagline:'Custom license tier.',price:15,days:90,maxDevices:2,popular:false,ctaLabel:'Get License',ctaUrl:'',features:['All supported platforms','Automatic updates']});\n  setSiteDirty(true);\n  renderPlanCards();\n});\nif($('save-site'))$('save-site').addEventListener('click',async()=>{\n  if(savingSite||!currentSite)return;\n  const payload=readSiteFieldsIntoState();\n  if(!payload)return;\n  const btn=$('save-site');\n  savingSite=true;btn.disabled=true;btn.textContent='Syncing…';\n  try{\n    const res=await call('site-save',{config:payload});\n    currentSite=res.config;\n    renderSiteEditor();\n    announce('Website & pricing synced live.');\n  }catch(e){\n    announce(e.message,true);\n  }finally{\n    savingSite=false;btn.disabled=false;btn.textContent='Save & sync to website';\n  }\n});\nif($('save-referrals'))$('save-referrals').addEventListener('click',async()=>{\n  if(savingReferrals)return;\n  const payload={\n    enabled:$('ref-enabled').checked,\n    starterClips:Number($('ref-starter').value),\n    referrerRewardClips:Number($('ref-referrer-reward').value),\n    refereeRewardClips:Number($('ref-referee-reward').value),\n    maxReferralsPerAccount:Number($('ref-max-referrals').value),\n  };\n  const btn=$('save-referrals');\n  savingReferrals=true;btn.disabled=true;btn.textContent='Saving…';\n  try{\n    const res=await call('referrals-save',{config:payload});\n    currentReferral=res.referralConfig;\n    renderReferralEditor();\n    announce('Referral clip rewards saved.');\n  }catch(e){\n    announce(e.message,true);\n  }finally{\n    savingReferrals=false;btn.disabled=false;btn.textContent='Save referral rewards';\n  }\n});\nwindow.addEventListener('beforeunload',event=>{if(newKey||drafts.size||siteDirty||referralDirty){event.preventDefault();event.returnValue=''}});\ndocument.addEventListener('visibilitychange',()=>{if(!document.hidden)void silentLiveSync(false)});\nwindow.addEventListener('focus',()=>{void silentLiveSync(false)});\nsetInterval(()=>{void silentLiveSync(false)},20000);\n(async()=>{try{await refresh();showDashboard()}catch(e){showLogin();if(!/session has ended/i.test(e.message))announce(e.message,true)}})();\n";
