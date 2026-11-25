import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker,{LicenseStore} from './worker.mjs';
import { signUpdateManifest, verifyUpdateManifest } from './sign-manifest.mjs';
const records=new Map(),devices=new Map(),attempts=new Map(),rates=new Map(),preferences=new Map(),resetRequests=new Map(),siteConfig=new Map(),fxCache=new Map(),referralAccounts=new Map(),referralClaims=new Map(),referralNonces=new Map(),referralConsumeLog=[],referralConfig=new Map(),resellers=new Map(),pointsConfigStore=new Map(),wafStrikes=new Map();
class Sql {
  exec(q,...a){
    if(q.startsWith('CREATE TABLE')||q.startsWith('CREATE INDEX')||q.startsWith('ALTER TABLE'))return [];
    if(q.startsWith('INSERT INTO licenses')&&q.includes('null,0,?')){const [id,hash,label,max,days,created,key_cipher='']=a;records.set(id,{id,key_hash:hash,label,max_devices:max,days,created_at:created,activated_at:null,expires_at:null,enabled:1,message:'',reseller_id:null,points_cost:0,key_cipher,download_count:0,last_download_at:null});return [];}
    if(q.startsWith('INSERT INTO licenses')){const [id,hash,label,max,days,created,reseller_id=null,points_cost=0,key_cipher='']=a;records.set(id,{id,key_hash:hash,label,max_devices:max,days,created_at:created,activated_at:null,expires_at:null,enabled:1,message:'',reseller_id,points_cost,key_cipher,download_count:0,last_download_at:null});return [];}
    if(q.startsWith('SELECT * FROM licenses WHERE key_hash='))return [...records.values()].filter(x=>x.key_hash===a[0]).map(x=>({...x}));
    if(q.startsWith('SELECT revision,quality,names FROM license_preferences'))return preferences.has(a[0])?[{...preferences.get(a[0])}]:[];
    if(q.startsWith('INSERT INTO license_preferences')){preferences.set(a[0],{revision:a[1],quality:a[2],names:a[3]});return [];}
    if(q.startsWith('SELECT * FROM licenses WHERE id='))return records.has(a[0])?[{...records.get(a[0])}]:[];
    if(q.startsWith('UPDATE licenses SET expires_at=')){records.get(a[1]).expires_at=a[0];return [];}
    if(q.startsWith('SELECT id,activated_at,reseller_id,days,max_devices,points_cost FROM licenses')){const r=records.get(a[0]);return r?[{id:r.id,activated_at:r.activated_at,reseller_id:r.reseller_id,days:r.days,max_devices:r.max_devices,points_cost:r.points_cost||0}]:[];}
    if(q.startsWith('SELECT id,activated_at,reseller_id FROM licenses'))return records.has(a[0])?[{id:a[0],activated_at:records.get(a[0]).activated_at,reseller_id:records.get(a[0]).reseller_id}]:[];
    if(q.startsWith('SELECT id,activated_at FROM licenses'))return records.has(a[0])?[{id:a[0],activated_at:records.get(a[0]).activated_at}]:[];
    if(q.startsWith('SELECT device_id FROM devices')){const x=devices.get(a[0]+'|'+a[1]);return x?[x]:[];}
    if(q.startsWith('SELECT count(*) AS total FROM devices'))return [{total:[...devices.values()].filter(x=>x.license_id===a[0]).length}];
    if(q.startsWith('UPDATE licenses SET activated_at')){Object.assign(records.get(a[2]),{activated_at:a[0],expires_at:a[1]});return [];}
    if(q.startsWith('INSERT INTO devices')){const [license_id,device_id,last_ip,last_seen]=a;devices.set(license_id+'|'+device_id,{license_id,device_id,last_ip,last_seen});return [];}
    if(q.startsWith('UPDATE licenses SET key_hash=?,key_cipher=?')){Object.assign(records.get(a[2]),{key_hash:a[0],key_cipher:a[1]});return [];}
    if(q.startsWith('UPDATE licenses SET download_count=')){const rec=records.get(a[2]);rec.download_count=Number(rec.download_count||0)+Number(a[0]);rec.last_download_at=a[1];return [];}
    if(q.startsWith('UPDATE licenses SET max_devices=?,enabled=?,message=?,days=?,expires_at=?,points_cost=?')){Object.assign(records.get(a[6]),{max_devices:a[0],enabled:a[1],message:a[2],days:a[3],expires_at:a[4],points_cost:a[5]});return [];}
    if(q.startsWith('UPDATE licenses SET max_devices')){Object.assign(records.get(a[5]),{max_devices:a[0],enabled:a[1],message:a[2],days:a[3],expires_at:a[4]});return [];}
    if(q.startsWith('DELETE FROM devices WHERE license_id=? AND')){devices.delete(a[0]+'|'+a[1]);return [];}
    if(q.startsWith('DELETE FROM devices WHERE license_id=?')){for(const [k,v] of devices){if(v.license_id===a[0])devices.delete(k);}return [];}
    if(q.startsWith('SELECT id,label,')&&q.includes('WHERE reseller_id=?'))return [...records.values()].filter(x=>x.reseller_id===a[0]).map(({key_hash,...other})=>({...other}));
    if(q.startsWith('SELECT id,label,'))return [...records.values()].map(({key_hash,...other})=>({...other}));
    if(q.startsWith('SELECT * FROM resellers WHERE id='))return resellers.has(a[0])?[{...resellers.get(a[0])}]:[];
    if(q.startsWith('SELECT * FROM resellers WHERE key_hash='))return [...resellers.values()].filter(x=>x.key_hash===a[0]).map(x=>({...x}));
    if(q.startsWith('SELECT id,name,contact,credits_total'))return [...resellers.values()].map(({key_hash,...other})=>({...other}));
    if(q.startsWith('INSERT INTO resellers')){const [id,key_hash,name,contact,credits_total,max_days_per_key,allow_lifetime,max_devices_per_key,days,created_at,expires_at,key_cipher='']=a;resellers.set(id,{id,key_hash,name,contact,credits_total,credits_used:0,max_days_per_key,allow_lifetime,max_devices_per_key,days,created_at,expires_at,enabled:1,key_version:1,message:'',key_cipher});return [];}
    if(q.startsWith('UPDATE resellers SET name=?')){Object.assign(resellers.get(a[10]),{name:a[0],contact:a[1],credits_total:a[2],max_days_per_key:a[3],allow_lifetime:a[4],max_devices_per_key:a[5],days:a[6],expires_at:a[7],enabled:a[8],message:a[9]});return [];}
    if(q.startsWith('UPDATE resellers SET key_hash=?,key_version=?,key_cipher=?')){Object.assign(resellers.get(a[3]),{key_hash:a[0],key_version:a[1],key_cipher:a[2]});return [];}
    if(q.startsWith('UPDATE resellers SET key_hash=?')){Object.assign(resellers.get(a[2]),{key_hash:a[0],key_version:a[1]});return [];}
    if(q.startsWith('UPDATE resellers SET credits_used=credits_used+?')){resellers.get(a[1]).credits_used+=Number(a[0]);return [];}
    if(q.startsWith('UPDATE resellers SET credits_used=credits_used+1')){resellers.get(a[0]).credits_used+=1;return [];}
    if(q.startsWith('SELECT payload,updated_at FROM reseller_points_config'))return pointsConfigStore.has(1)?[{...pointsConfigStore.get(1)}]:[];
    if(q.startsWith('INSERT INTO reseller_points_config')){pointsConfigStore.set(1,{payload:a[0],updated_at:a[1]});return [];}
    if(q.startsWith('SELECT license_id,'))return [...devices.values()];
    if(q.startsWith('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests WHERE license_id=?'))return [...resetRequests.values()].filter(x=>x.license_id===a[0]).sort((x,y)=>String(y.created_at).localeCompare(String(x.created_at))).slice(0,1);
    if(q.startsWith('SELECT id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified FROM reset_requests ORDER BY'))return [...resetRequests.values()].sort((x,y)=>String(y.created_at).localeCompare(String(x.created_at)));
    if(q.startsWith('SELECT id FROM reset_requests WHERE license_id=? AND status=?'))return [...resetRequests.values()].filter(x=>x.license_id===a[0]&&x.status===a[1]).map(x=>({id:x.id}));
    if(q.startsWith('SELECT id,license_id,status FROM reset_requests WHERE id=?'))return resetRequests.has(a[0])?[{id:a[0],license_id:resetRequests.get(a[0]).license_id,status:resetRequests.get(a[0]).status}]:[];
    if(q.startsWith('INSERT INTO reset_requests')){const [id,license_id,device_id,reason,status,admin_note,created_at,resolved_at]=a;resetRequests.set(id,{id,license_id,device_id,reason,status,admin_note,created_at,resolved_at,notified:0});return [];}
    if(q.startsWith('UPDATE reset_requests SET status=?')){Object.assign(resetRequests.get(a[3]),{status:a[0],admin_note:a[1],resolved_at:a[2],notified:0});return [];}
    if(q.startsWith('UPDATE reset_requests SET notified=1')){const row=resetRequests.get(a[0]);if(row&&row.license_id===a[1])row.notified=1;return [];}
    if(q.startsWith('SELECT attempts,started'))return attempts.has(a[0])?[{...attempts.get(a[0])}]:[];
    if(q.startsWith('INSERT INTO login_attempts')){attempts.set(a[0],{attempts:1,started:a[1]});return [];}
    if(q.startsWith('UPDATE login_attempts')){attempts.get(a[0]).attempts++;return [];}
    if(q.startsWith('DELETE FROM login_attempts')){attempts.delete(a[0]);return [];}
    if(q.startsWith('DELETE FROM validation_rates')){for(const [k,v] of rates){if(v.started<a[0])rates.delete(k);}return [];}
    if(q.startsWith('SELECT requests,started'))return rates.has(a[0])?[{...rates.get(a[0])}]:[];
    if(q.startsWith('INSERT INTO validation_rates')){rates.set(a[0],{requests:1,started:a[1]});return [];}
    if(q.startsWith('UPDATE validation_rates')){rates.get(a[0]).requests++;return [];}
    if(q.startsWith('SELECT payload,updated_at FROM site_config'))return siteConfig.has(1)?[{...siteConfig.get(1)}]:[];
    if(q.startsWith('INSERT INTO site_config')){siteConfig.set(1,{payload:a[0],updated_at:a[1]});return [];}
    if(q.startsWith('SELECT rates,fetched_at FROM fx_cache'))return fxCache.has(a[0])?[{...fxCache.get(a[0])}]:[];
    if(q.startsWith('INSERT INTO fx_cache')){fxCache.set(a[0],{rates:a[1],fetched_at:a[2]});return [];}
    if(q.startsWith('SELECT payload,updated_at FROM referral_config'))return referralConfig.has(1)?[{...referralConfig.get(1)}]:[];
    if(q.startsWith('INSERT INTO referral_config')){referralConfig.set(1,{payload:a[0],updated_at:a[1]});return [];}
    if(q.startsWith('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE device_id='))return referralAccounts.has(a[0])?[{...referralAccounts.get(a[0])}]:[];
    if(q.startsWith('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at,hardware_id,starter_granted FROM referral_accounts WHERE code='))return [...referralAccounts.values()].filter(x=>x.code===a[0]).map(x=>({...x}));
    if(q.startsWith('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at FROM referral_accounts WHERE device_id='))return referralAccounts.has(a[0])?[{...referralAccounts.get(a[0])}]:[];
    if(q.startsWith('SELECT device_id,code,referred_by,bonus_credits,used_credits,referrals_count,ip_hash,created_at FROM referral_accounts WHERE code='))return [...referralAccounts.values()].filter(x=>x.code===a[0]).map(x=>({...x}));
    if(q.startsWith('SELECT device_id FROM referral_accounts WHERE code='))return [...referralAccounts.values()].filter(x=>x.code===a[0]).map(x=>({device_id:x.device_id}));
    if(q.startsWith('SELECT count(*) AS total FROM referral_accounts WHERE hardware_id=? AND starter_granted>0'))return [{total:[...referralAccounts.values()].filter(x=>x.hardware_id===a[0]&&x.starter_granted>0).length}];
    if(q.startsWith('SELECT count(*) AS total FROM referral_accounts WHERE ip_hash=? AND starter_granted>0'))return [{total:[...referralAccounts.values()].filter(x=>x.ip_hash===a[0]&&x.starter_granted>0&&x.created_at>=a[1]).length}];
    if(q.startsWith('UPDATE referral_accounts SET hardware_id=?')){const row=referralAccounts.get(a[1]);if(row)row.hardware_id=a[0];return [];}
    if(q.startsWith('SELECT code,bonus_credits,used_credits,referrals_count FROM referral_accounts'))return [...referralAccounts.values()].map(x=>({code:x.code,bonus_credits:x.bonus_credits,used_credits:x.used_credits,referrals_count:x.referrals_count}));
    if(q.startsWith('INSERT INTO referral_accounts')){const [device_id,code,ip_hash,created_at,hardware_id='',starter_granted=-1]=a;referralAccounts.set(device_id,{device_id,code,referred_by:null,bonus_credits:0,used_credits:0,referrals_count:0,ip_hash,created_at,hardware_id,starter_granted});return [];}
    if(q.startsWith('SELECT count(*) AS total FROM referral_claims WHERE hardware_id=?'))return [{total:[...referralClaims.values()].filter(x=>x.hardware_id===a[0]).length}];
    if(q.startsWith('SELECT count(*) AS total FROM referral_claims WHERE referrer_device_id=?'))return [{total:[...referralClaims.values()].filter(x=>x.referrer_device_id===a[0]&&x.created_at>=a[1]).length}];
    if(q.startsWith('SELECT count(*) AS total FROM referral_claims WHERE ip_hash=?'))return [{total:[...referralClaims.values()].filter(x=>x.ip_hash===a[0]&&x.created_at>=a[1]).length}];
    if(q.startsWith('INSERT INTO referral_claims')){const [id,referrer_device_id,referee_device_id,ip_hash,created_at,hardware_id='']=a;referralClaims.set(id,{id,referrer_device_id,referee_device_id,ip_hash,created_at,hardware_id});return [];}
    if(q.startsWith('UPDATE referral_accounts SET bonus_credits=bonus_credits+?,referrals_count=referrals_count+1')){const row=referralAccounts.get(a[1]);row.bonus_credits+=a[0];row.referrals_count+=1;return [];}
    if(q.startsWith('UPDATE referral_accounts SET bonus_credits=bonus_credits+?,referred_by=?')){const row=referralAccounts.get(a[2]);row.bonus_credits+=a[0];row.referred_by=a[1];return [];}
    if(q.startsWith('UPDATE referral_accounts SET used_credits=used_credits+1 WHERE device_id=? AND used_credits=?')){const row=referralAccounts.get(a[0]);if(row&&row.used_credits===a[1]&&row.used_credits<a[2])row.used_credits+=1;return [];}
    if(q.startsWith('UPDATE referral_accounts SET used_credits=used_credits+1')){const row=referralAccounts.get(a[0]);row.used_credits+=1;return [];}
    if(q.startsWith('DELETE FROM referral_nonces')){for(const [k,v] of referralNonces){if(v.created_at<a[0])referralNonces.delete(k);}return [];}
    if(q.startsWith('SELECT nonce FROM referral_nonces')){return referralNonces.has(a[0])?[{nonce:a[0]}]:[];}
    if(q.startsWith('INSERT INTO referral_nonces')){referralNonces.set(a[0],{nonce:a[0],device_id:a[1],created_at:a[2]});return [];}
    if(q.startsWith('DELETE FROM referral_consume_log')){for(let i=referralConsumeLog.length-1;i>=0;i--){if(referralConsumeLog[i].created_at<a[0])referralConsumeLog.splice(i,1);}return [];}
    if(q.startsWith('SELECT count(*) AS total FROM referral_consume_log WHERE ip_hash=?')){return [{total:referralConsumeLog.filter(x=>x.ip_hash===a[0]&&x.created_at>=a[1]).length}];}
    if(q.startsWith('INSERT INTO referral_consume_log')){referralConsumeLog.push({id:a[0],device_id:a[1],hardware_id:a[2],ip_hash:a[3],url_hash:a[4],created_at:a[5]});return [];}
    if(q.startsWith('DELETE FROM waf_strikes')){for(const [k,v] of wafStrikes){if(v.window_started<a[0]&&v.banned_until<a[1])wafStrikes.delete(k);}return [];}
    if(q.startsWith('SELECT strikes,window_started,banned_until FROM waf_strikes')){return wafStrikes.has(a[0])?[{...wafStrikes.get(a[0])}]:[];}
    if(q.startsWith('INSERT INTO waf_strikes')){wafStrikes.set(a[0],{strikes:a[1],window_started:a[2],banned_until:a[3]});return [];}
    throw Error('Unexpected SQL: '+q);
  }
}
const secret='test-only-super-long-random-administrator-value';
const dbPath=join(dirname(fileURLToPath(import.meta.url)),'runs',crypto.randomUUID(),'checks.sqlite');
const py='import json,sqlite3,sys\np=json.loads(sys.argv[1]); c=sqlite3.connect(p["db"]); c.row_factory=sqlite3.Row; r=c.execute(p["q"],p["a"]); out=[dict(x) for x in r.fetchall()] if r.description else []; c.commit(); c.close(); print(json.dumps(out))';
const pyBin=process.env.PYTHON||(spawnSync('python3',['--version'],{encoding:'utf8'}).status===0?'python3':'python');
class RealSql { constructor(){mkdirSync(dirname(dbPath),{recursive:true});} exec(q,...a){const p=spawnSync(pyBin,['-c',py,JSON.stringify({db:dbPath,q,a})],{encoding:'utf8'});if(p.error)throw p.error;if(p.status!==0)throw Error(p.stderr||`SQLite helper exited with code ${p.status}`);return JSON.parse(p.stdout);} }
const env={ADMIN_TOKEN:secret,DISABLE_LIVE_FX:true};const store=new LicenseStore({storage:{sql:process.env.REAL_SQLITE==='1'?new RealSql():new Sql()}},env);
env.LICENSES={idFromName:()=>1,get:()=>({fetch:(url,opts)=>store.fetch(new Request(url,opts))})};
const origin='https://license.example';let cookie='';
const css=await (await worker.fetch(new Request(origin+'/admin.css'),env)).text();
assert.match(css,/\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*\}/,'Hidden portal forms must stay hidden despite form display styles.');
async function request(path,data={},options={}){const headers={'content-type':'application/json'};if(!options.noOrigin)headers.origin=origin;Object.assign(headers,options.headers);if(cookie&&!options.noCookie)headers.cookie=cookie;if(options.ip)headers['cf-connecting-ip']=options.ip;const response=await worker.fetch(new Request(origin+path,{method:'POST',headers,body:JSON.stringify(data)}),env);const parsed=await response.json();return {response,parsed};}
let r=await request('/api/admin/list');assert.equal(r.response.status,401);
r=await request('/api/admin/login',{password:secret},{noOrigin:true});assert.equal(r.response.status,403);
r=await request('/api/admin/login',{password:secret},{headers:{origin:'https://evil.example'}});assert.equal(r.response.status,403);
for(let i=0;i<5;i++){r=await request('/api/admin/login',{password:'wrong'},{ip:'198.51.100.1'});assert.equal(r.response.status,401);}
r=await request('/api/admin/login',{password:secret},{ip:'198.51.100.1'});assert.equal(r.response.status,429);
r=await request('/api/admin/login',{password:secret},{ip:'198.51.100.2'});assert.equal(r.response.status,200);
const set=r.response.headers.get('set-cookie');assert.match(set,/HttpOnly/);assert.match(set,/Secure/);assert.match(set,/SameSite=Strict/);assert.match(set,/Max-Age=14400(?:;|$)/);cookie=set.split(';')[0];
assert(!JSON.stringify(r.parsed).includes(secret));
const standardCookie=cookie, realNow=Date.now;
try {
  Date.now=()=>realNow()+4*3600000+1000;
  r=await request('/api/admin/list');assert.equal(r.response.status,401,'Standard sessions must expire after four hours');
} finally { Date.now=realNow; }
r=await request('/api/admin/login',{password:secret,remember:true},{ip:'198.51.100.3'});assert.equal(r.response.status,200);
const rememberedSet=r.response.headers.get('set-cookie');assert.match(rememberedSet,/HttpOnly/);assert.match(rememberedSet,/Secure/);assert.match(rememberedSet,/SameSite=Strict/);assert.match(rememberedSet,/Max-Age=2592000(?:;|$)/);cookie=rememberedSet.split(';')[0];
const rememberedCookie=cookie;
try {
  Date.now=()=>realNow()+5*3600000;
  r=await request('/api/admin/list');assert.equal(r.response.status,200,'Remembered session must survive a normal four-hour expiry');
  Date.now=()=>realNow()+30*86400000+1000;
  r=await request('/api/admin/list');assert.equal(r.response.status,401,'Remembered sessions must expire after thirty days');
} finally { Date.now=realNow; }
env.ADMIN_TOKEN='different-rotated-super-long-administrator-value';r=await request('/api/admin/list');assert.equal(r.response.status,401,'Password rotation must invalidate remembered sessions');env.ADMIN_TOKEN=secret;
const rDot=rememberedCookie.lastIndexOf('.');cookie=rememberedCookie.slice(0,rDot+1)+(rememberedCookie[rDot+1]==='a'?'b':'a')+rememberedCookie.slice(rDot+2);r=await request('/api/admin/list');assert.equal(r.response.status,401,'Tampered remembered sessions must fail');
cookie=standardCookie;
r=await request('/api/admin/create',{label:'Customer',maxDevices:1,days:30});assert.equal(r.response.status,200);const {id,key}=r.parsed;assert.match(key,/^CD-[\w-]{32}$/);assert(!JSON.stringify([...store.sql.exec('SELECT * FROM licenses WHERE id=?',id)]).includes(key));
const one='a'.repeat(64),two='b'.repeat(64);
r=await request('/api/validate',{key,deviceId:one},{ip:'203.0.113.22'});assert.equal(r.parsed.status,'active');assert(r.parsed.expiresAt);const firstExpiry=r.parsed.expiresAt;
const names=['One','Two','Three','Four','Five'];
r=await request('/api/preferences',{key,deviceId:one,action:'read'});assert.equal(r.parsed.revision,0);
r=await request('/api/preferences',{key,deviceId:one,action:'write',revision:0,quality:2,names});assert.equal(r.parsed.revision,1);
r=await request('/api/preferences',{key,deviceId:one,action:'read'});assert.equal(r.parsed.quality,2);assert.deepEqual(r.parsed.names,names);
r=await request('/api/preferences',{key,deviceId:one,action:'write',revision:0,quality:0,names});assert.equal(r.response.status,409);
r=await request('/api/preferences',{key,deviceId:two,action:'read'});assert.equal(r.response.status,403);
r=await request('/api/validate',{key,deviceId:one},{ip:'203.0.113.23'});assert.equal(r.parsed.expiresAt,firstExpiry);
r=await request('/api/validate',{key,deviceId:two});assert.equal(r.parsed.status,'device_limit');
r=await request('/api/admin/list');assert.equal(r.parsed.devices[0].last_ip,'203.0.113.23');assert.equal(r.parsed.licenses.find(x=>x.id===id).license_key,key,'Authenticated admin list must decrypt and return saved customer license_key');assert(!JSON.stringify(r.parsed).includes('key_cipher'),'Raw key_cipher must not be leaked in JSON');
r=await request('/api/admin/remove-device',{id,deviceId:one});assert.equal(r.response.status,200);
r=await request('/api/validate',{key,deviceId:two});assert.equal(r.parsed.status,'active');
r=await request('/api/admin/edit',{id,enabled:false,maxDevices:1,days:30,message:'Payment expired'});assert.equal(r.response.status,200);
r=await request('/api/preferences',{key,deviceId:two,action:'read'});assert.equal(r.response.status,403);
r=await request('/api/validate',{key,deviceId:two});assert.equal(r.parsed.status,'revoked');assert.equal(r.parsed.message,'Payment expired');
r=await request('/api/admin/edit',{id,enabled:true,maxDevices:2,days:30,message:''});assert.equal(r.response.status,200);
r=await request('/api/validate',{key,deviceId:two});assert.equal(r.parsed.status,'active');
r=await request('/api/validate',{key,deviceId:one});assert.equal(r.parsed.status,'active');
r=await request('/api/admin/edit',{id,enabled:true,maxDevices:1,days:30,message:''});assert.equal(r.response.status,400);assert.match(r.parsed.error,/Remove devices/);
r=await request('/api/admin/edit',{id,enabled:true,maxDevices:2,days:60,message:''});assert.equal(r.response.status,200);
r=await request('/api/validate',{key,deviceId:one});assert(Date.parse(r.parsed.expiresAt)-Date.parse(firstExpiry)>29*86400000);
store.sql.exec('UPDATE licenses SET expires_at=? WHERE id=?','2000-01-01T00:00:00.000Z',id);r=await request('/api/validate',{key,deviceId:two});assert.equal(r.parsed.status,'expired');
r=await request('/api/admin/create',{label:'Unlimited',maxDevices:1,days:0});assert.equal(r.response.status,200);const unlimited=r.parsed.key;
r=await request('/api/validate',{key:unlimited,deviceId:one});assert.equal(r.parsed.status,'active');assert.equal(r.parsed.expiresAt,null);
r=await request('/api/preferences',{key:unlimited,deviceId:one,action:'read'});assert.equal(r.parsed.revision,0,'Each license has its own preferences');
const fresh=await request('/api/admin/create',{label:'Concurrent',maxDevices:1,days:7});const race=await Promise.all([request('/api/validate',{key:fresh.parsed.key,deviceId:one}),request('/api/validate',{key:fresh.parsed.key,deviceId:two})]);assert.deepEqual(race.map(x=>x.parsed.status).sort(),['active','device_limit']);
if(process.env.REAL_SQLITE!=='1'){for(let i=0;i<120;i++){r=await request('/api/validate',{key:unlimited,deviceId:one},{ip:'192.0.2.20'});assert.equal(r.parsed.status,'active');}r=await request('/api/validate',{key:unlimited,deviceId:one},{ip:'192.0.2.20'});assert.equal(r.response.status,429);}
r=await request('/api/validate',{key:unlimited,deviceId:one},{ip:'192.0.2.21'});assert.equal(r.parsed.status,'active');
r=await request('/api/admin/list',{}, {headers:{origin:'https://evil.example'}});assert.equal(r.response.status,403);
const saved=cookie;const dot=cookie.lastIndexOf('.');cookie=cookie.slice(0,dot+1)+(cookie[dot+1]==='a'?'b':'a')+cookie.slice(dot+2);r=await request('/api/admin/list');assert.equal(r.response.status,401);cookie=saved;
const html=await (await worker.fetch(new Request(origin+'/'),env)).text();
assert.match(html,/id="save-all"/,'Admin portal must expose single Save all changes button');
assert.match(html,/id="stat-downloads"/,'Admin portal must expose Clips downloaded summary stat');
const batchA=await request('/api/admin/create',{label:'Batch A',maxDevices:2,days:30});assert.equal(batchA.response.status,200);
const batchB=await request('/api/admin/create',{label:'Batch B',maxDevices:2,days:30});assert.equal(batchB.response.status,200);
r=await request('/api/admin/edit-batch',{edits:[{id:batchA.parsed.id,enabled:true,maxDevices:5,days:90,message:'Updated A'},{id:batchB.parsed.id,enabled:false,maxDevices:3,days:0,message:'Paused B'}]});
assert.equal(r.response.status,200);assert.equal(r.parsed.updated,2);
r=await request('/api/admin/list');
const foundA=r.parsed.licenses.find(x=>x.id===batchA.parsed.id),foundB=r.parsed.licenses.find(x=>x.id===batchB.parsed.id);
assert.equal(foundA.max_devices,5);assert.equal(foundA.days,90);assert.equal(foundB.enabled,0);assert.equal(foundB.message,'Paused B');
// Atomic batch rejection: if one license fails device-count validation, neither license is modified
r=await request('/api/validate',{key:batchA.parsed.key,deviceId:one});assert.equal(r.parsed.status,'active');
r=await request('/api/validate',{key:batchA.parsed.key,deviceId:two});assert.equal(r.parsed.status,'active');
r=await request('/api/admin/edit-batch',{edits:[{id:batchB.parsed.id,enabled:true,maxDevices:7,days:14,message:''},{id:batchA.parsed.id,enabled:true,maxDevices:1,days:90,message:''}]});
assert.equal(r.response.status,400);
r=await request('/api/admin/list');
assert.equal(r.parsed.licenses.find(x=>x.id===batchB.parsed.id).max_devices,3,'Failed batch must not partially apply earlier edits');
// Device reset request + admin approval + in-app notification flow
r=await request('/api/reset-request',{key:batchA.parsed.key,deviceId:one,reason:'hi'},{ip:'192.0.2.30'});
assert.equal(r.response.status,400,'Reason shorter than 5 chars must fail');
r=await request('/api/reset-request',{key:batchA.parsed.key,deviceId:one,reason:'Switching to my new Windows 11 laptop'},{ip:'192.0.2.30'});
assert.equal(r.response.status,200);
const resetReqId=r.parsed.resetRequest.id;
assert.match(resetReqId,/^R-[0-9a-f-]{36}$/);
assert.equal(r.parsed.resetRequest.status,'pending');
r=await request('/api/reset-request',{key:batchA.parsed.key,deviceId:one,reason:'Duplicate pending request'},{ip:'192.0.2.30'});
assert.equal(r.response.status,409,'Duplicate pending reset request must be rejected');
r=await request('/api/admin/list');
assert.ok(r.parsed.resetRequests.some(x=>x.id===resetReqId&&x.reason==='Switching to my new Windows 11 laptop'),'Admin list must include pending reset request');
r=await request('/api/admin/resolve-reset',{requestId:resetReqId,decision:'approved',note:'Enjoy your new PC!'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.status,'approved');
r=await request('/api/license-info',{key:batchA.parsed.key,deviceId:one},{ip:'192.0.2.31'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.activeDevices,0,'Approving reset request must clear registered devices');
assert.equal(r.parsed.days,90);
assert.equal(r.parsed.maxDevices,5);
assert.equal(r.parsed.resetRequest.status,'approved');
assert.equal(r.parsed.resetRequest.adminNote,'Enjoy your new PC!');
assert.equal(r.parsed.resetRequest.notified,false);
// User acknowledges notification
r=await request('/api/license-info',{key:batchA.parsed.key,deviceId:one,ackResetId:resetReqId},{ip:'192.0.2.31'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.resetRequest.notified,true,'Acknowledging notification must set notified=true');
// Website & pricing sync + IP country-to-currency detection tests
const pubPhResp=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-ipcountry':'PH'}}),env);
assert.equal(pubPhResp.status,200);
assert.equal(pubPhResp.headers.get('access-control-allow-origin'),'*');
const pubPh=await pubPhResp.json();
assert.equal(pubPh.visitor.country,'PH');
assert.equal(pubPh.visitor.currency,'PHP');
assert.ok(pubPh.visitor.rate>40,'PH visitor must receive PHP exchange rate');
assert.equal(pubPh.config.plans.length,3);
// Admin site-get & site-save validation (blocks javascript: URLs and unauthenticated calls)
r=await request('/api/admin/site-save',{config:{...pubPh.config,downloadUrl:'javascript:alert(1)'}});
assert.equal(r.response.status,400,'Unsafe javascript: downloadUrl must be rejected');
r=await request('/api/admin/site-save',{config:{...pubPh.config}},{noCookie:true});
assert.equal(r.response.status,401,'Unauthenticated site-save must fail');
const updatedPlans=pubPh.config.plans.map((p,i)=>i===0?{...p,name:'Creator Pass',price:12,days:45,maxDevices:2}:p);
r=await request('/api/admin/site-save',{config:{...pubPh.config,heroTitle:'Synced Hero Headline',plans:updatedPlans}});
assert.equal(r.response.status,200);
assert.equal(r.parsed.config.heroTitle,'Synced Hero Headline');
const pubGbResp=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-ipcountry':'GB'}}),env);
const pubGb=await pubGbResp.json();
assert.equal(pubGb.visitor.currency,'GBP');
assert.equal(pubGb.config.heroTitle,'Synced Hero Headline');
assert.equal(pubGb.config.plans[0].days,45);
assert.equal(pubGb.config.plans[0].price,12);
r=await request('/api/admin/logout');assert.match(r.response.headers.get('set-cookie'),/Max-Age=0/);
// Ed25519 challenge-response proof tests (Upgrade 2)
const keyPair=await crypto.subtle.generateKey('Ed25519',true,['sign','verify']);
const pkcs8=new Uint8Array(await crypto.subtle.exportKey('pkcs8',keyPair.privateKey));
const rawPub=new Uint8Array(await crypto.subtle.exportKey('raw',keyPair.publicKey));
assert.equal(rawPub.length,32,'Ed25519 raw public key must be 32 bytes');
env.LICENSE_SIGNING_PRIVATE_KEY=btoa(String.fromCharCode(...pkcs8));
const nonce='0123456789abcdef0123456789abcdef';
r=await request('/api/validate',{key:unlimited,deviceId:one,nonce},{ip:'192.0.2.22'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.status,'active');
assert.ok(r.parsed.proof,'Signed proof must be returned when nonce and signing key are present');
assert.equal(r.parsed.proof.nonce,nonce);
assert.equal(typeof r.parsed.proof.issuedAt,'number');
const canonical=`clip-license-v2|${nonce}|${one}|active||${r.parsed.proof.issuedAt}`;
const sigBytes=Uint8Array.from(atob(r.parsed.proof.signature),c=>c.charCodeAt(0));
assert.equal(sigBytes.length,64,'Ed25519 signature must be 64 bytes');
const pubVerifyKey=await crypto.subtle.importKey('raw',rawPub,{name:'Ed25519'},false,['verify']);
const validSig=await crypto.subtle.verify('Ed25519',pubVerifyKey,sigBytes,new TextEncoder().encode(canonical));
assert.equal(validSig,true,'Ed25519 proof signature must verify against canonical payload');
// Reject forged/tampered payload
const badSig=await crypto.subtle.verify('Ed25519',pubVerifyKey,sigBytes,new TextEncoder().encode(canonical.replace(one,two)));
assert.equal(badSig,false,'Signature must not verify for a different deviceId');
// Backwards compatibility: v1 request without nonce succeeds without proof
r=await request('/api/validate',{key:unlimited,deviceId:one},{ip:'192.0.2.23'});
assert.equal(r.parsed.status,'active');
assert.equal(r.parsed.proof,undefined,'Requests without nonce must remain backwards-compatible');
// Invalid nonce format (e.g. pipe injection) rejected with 400
r=await request('/api/validate',{key:unlimited,deviceId:one,nonce:'bad|nonce|injection'},{ip:'192.0.2.24'});
assert.equal(r.response.status,400);
// Referral clip credits + anti-abuse + signed permit tests
const devRefA='c'.repeat(64), devRefB='d'.repeat(64);
r=await request('/api/referral/status',{deviceId:devRefA},{ip:'198.51.100.50'});
assert.equal(r.response.status,200);
assert.match(r.parsed.code,/^REF-[A-Z0-9]{6}$/);
assert.equal(r.parsed.remainingClips,2,'Default starter clips must be 2');
const refCodeA=r.parsed.code;
// Self-referral blocked
r=await request('/api/referral/redeem',{deviceId:devRefA,code:refCodeA},{ip:'198.51.100.51'});
assert.equal(r.response.status,400,'Self-referral must be rejected');
// Same-IP self-farming blocked
r=await request('/api/referral/redeem',{deviceId:devRefB,code:refCodeA},{ip:'198.51.100.50'});
assert.equal(r.response.status,403,'Same-IP referral farming must be rejected');
// Genuine friend on different IP succeeds and rewards both devices
r=await request('/api/referral/redeem',{deviceId:devRefB,code:refCodeA},{ip:'198.51.100.52'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.awarded,3);
assert.equal(r.parsed.status.remainingClips,5,'Friend gets 2 starter + 3 bonus = 5 clips');
assert.equal(r.parsed.status.referredBy,refCodeA);
// Duplicate redemption on same device blocked
r=await request('/api/referral/redeem',{deviceId:devRefB,code:refCodeA},{ip:'198.51.100.52'});
assert.equal(r.response.status,409,'Device cannot redeem a second referral code');
// Inviter received +5 bonus clips (2 starter + 5 bonus = 7)
r=await request('/api/referral/status',{deviceId:devRefA},{ip:'198.51.100.50'});
assert.equal(r.parsed.remainingClips,7);
assert.equal(r.parsed.referralsCount,1);
// Consume credit with signed Ed25519 permit
const refNonce='abcdef0123456789abcdef0123456789';
r=await request('/api/referral/consume',{deviceId:devRefB,nonce:refNonce},{ip:'198.51.100.52'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.status.remainingClips,4);
assert.ok(r.parsed.permit,'Signed referral permit must be issued');
const refCanonical=`clip-referral-v2|${refNonce}|${devRefB}|4|${r.parsed.permit.issuedAt}`;
const refSigBytes=Uint8Array.from(atob(r.parsed.permit.signature),c=>c.charCodeAt(0));
assert.equal(await crypto.subtle.verify('Ed25519',pubVerifyKey,refSigBytes,new TextEncoder().encode(refCanonical)),true,'Referral permit signature must verify');
// Exhaust remaining 4 clips, then 5th attempt returns 403
for(let i=0;i<4;i++){r=await request('/api/referral/consume',{deviceId:devRefB},{ip:'198.51.100.52'});assert.equal(r.response.status,200);}
r=await request('/api/referral/consume',{deviceId:devRefB},{ip:'198.51.100.52'});
assert.equal(r.response.status,403,'Exhausted referral balance must be rejected');

// Free-clip anti-abuse hardening checks:
// 1) Nonce replay rejected (409)
r=await request('/api/referral/consume',{deviceId:devRefA,nonce:refNonce},{ip:'198.51.100.50'});
assert.equal(r.response.status,409,'Replaying an already-used free-clip nonce must be rejected');
// 2) URL-bound v3 Ed25519 permit signs urlHash strictly
const v3Nonce='1234567890abcdef1234567890abcdef';
const v3UrlHash='f'.repeat(64);
r=await request('/api/referral/consume',{deviceId:devRefA,nonce:v3Nonce,urlHash:v3UrlHash},{ip:'198.51.100.50'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.permit.version,3,'URL-bound referral permit must be v3');
assert.equal(r.parsed.permit.urlHash,v3UrlHash);
const v3Canonical=`clip-referral-v3|${v3Nonce}|${devRefA}|${r.parsed.status.remainingClips}|${v3UrlHash}|${r.parsed.permit.issuedAt}`;
const v3SigBytes=Uint8Array.from(atob(r.parsed.permit.signature),c=>c.charCodeAt(0));
assert.equal(await crypto.subtle.verify('Ed25519',pubVerifyKey,v3SigBytes,new TextEncoder().encode(v3Canonical)),true,'v3 URL-bound permit signature must verify');
assert.equal(await crypto.subtle.verify('Ed25519',pubVerifyKey,v3SigBytes,new TextEncoder().encode(v3Canonical.replace(v3UrlHash,'e'.repeat(64)))),false,'v3 permit must reject swapped urlHash');
// 3) Hardware spoofing check: same hardwareId with new deviceId gets 0 starter clips (even from a new IP/VPN!)
const hwShared='9'.repeat(64), devHw1='1'.repeat(64), devHw2='2'.repeat(64);
r=await request('/api/referral/status',{deviceId:devHw1,hardwareId:hwShared},{ip:'203.0.113.80'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.starterClips,2,'First PC registration receives starter clips');
const hw1Code=r.parsed.code;
r=await request('/api/referral/status',{deviceId:devHw2,hardwareId:hwShared},{ip:'203.0.113.81'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.starterClips,0,'Spoofed deviceId on same hardware must receive 0 starter clips');
assert.equal(r.parsed.remainingClips,0);
// 4) VPN + MachineGuid reset self-referral on same hardware blocked (403)
r=await request('/api/referral/redeem',{deviceId:devHw2,hardwareId:hwShared,code:hw1Code},{ip:'203.0.113.81'});
assert.equal(r.response.status,403,'Same-hardware self-referral over a different IP must be rejected');
// 5) Per-IP starter clip cap: 3rd new device from same IP gets 0 starter clips
const devIp1='3'.repeat(64), devIp2='4'.repeat(64), devIp3='5'.repeat(64);
assert.equal((await request('/api/referral/status',{deviceId:devIp1},{ip:'203.0.113.90'})).parsed.starterClips,2);
assert.equal((await request('/api/referral/status',{deviceId:devIp2},{ip:'203.0.113.90'})).parsed.starterClips,2);
assert.equal((await request('/api/referral/status',{deviceId:devIp3},{ip:'203.0.113.90'})).parsed.starterClips,0,'3rd new device on same IP must receive 0 starter clips');
// 6) Mutual referral loop blocked (A referred B -> B cannot refer A)
const devRefBStatus=(await request('/api/referral/status',{deviceId:devRefB},{ip:'198.51.100.52'})).parsed;
r=await request('/api/referral/redeem',{deviceId:devRefA,code:devRefBStatus.code},{ip:'198.51.100.50'});
assert.equal(r.response.status,403,'Mutual referral loop must be rejected');
// 7) Concurrent double-spend race on final free clip: only 1 succeeds, balance never goes negative
r=await request('/api/referral/consume',{deviceId:devIp1},{ip:'203.0.113.90'});
assert.equal(r.parsed.status.remainingClips,1);
const freeRace=await Promise.all([
  request('/api/referral/consume',{deviceId:devIp1,nonce:'aaaa1111bbbb2222cccc3333dddd4444'},{ip:'203.0.113.90'}),
  request('/api/referral/consume',{deviceId:devIp1,nonce:'eeee5555ffff66667777888899990000'},{ip:'203.0.113.90'}),
]);
assert.deepEqual(freeRace.map(x=>x.response.status).sort(),[200,403],'Concurrent consume on last free clip must succeed exactly once');
assert.equal((await request('/api/referral/status',{deviceId:devIp1},{ip:'203.0.113.90'})).parsed.remainingClips,0);

// Admin referral config save (requires valid session)
r=await request('/api/admin/referrals-save',{config:{enabled:true,starterClips:3,referrerRewardClips:8,refereeRewardClips:4,maxReferralsPerAccount:100}},{noCookie:true});
assert.equal(r.response.status,401);
r=await request('/api/admin/login',{password:secret},{ip:'198.51.100.60'});cookie=r.response.headers.get('set-cookie').split(';')[0];
r=await request('/api/admin/referrals-save',{config:{enabled:true,starterClips:3,referrerRewardClips:8,refereeRewardClips:4,maxReferralsPerAccount:100}});
assert.equal(r.response.status,200);
assert.equal(r.parsed.referralConfig.referrerRewardClips,8);
// Separate Reseller License (RS-) + Quota Enforcement + Scoped Isolation + Key Rotation Tests
const rslOrigin='https://clip-downloader-reseller.digital-world-9896a4.workers.dev';
async function resellerReq(path,data={},token='',options={}){
  const headers={'content-type':'application/json',origin:options.origin??rslOrigin};
  if(token)headers.authorization='Bearer '+token;
  if(options.ip)headers['cf-connecting-ip']=options.ip;
  const response=await worker.fetch(new Request(origin+path,{method:'POST',headers,body:JSON.stringify(data)}),env);
  const parsed=await response.json();
  return {response,parsed};
}
// Admin creates Reseller A (45 points, max 90d, max 2 devices, no lifetime) & Reseller B (250 points, lifetime allowed)
r=await request('/api/admin/resellers-create',{name:'Partner Studio A',contact:'@studioA',pointsTotal:45,maxDaysPerKey:90,allowLifetime:false,maxDevicesPerKey:2,days:365});
assert.equal(r.response.status,200);
const rslA=r.parsed;
assert.match(rslA.key,/^RS-[A-Za-z0-9_-]{32}$/,'Reseller key must use separate RS- prefix');
assert.match(rslA.id,/^RSL-[0-9a-f-]{36}$/);
assert(!JSON.stringify([...store.sql.exec('SELECT * FROM resellers WHERE id=?',rslA.id)]).includes(rslA.key),'Reseller key must be hashed at rest');

r=await request('/api/admin/resellers-create',{name:'Partner Studio B',contact:'@studioB',pointsTotal:250,maxDaysPerKey:365,allowLifetime:true,maxDevicesPerKey:5,days:0});
assert.equal(r.response.status,200);
const rslB=r.parsed;

// RS- reseller key MUST NOT activate the customer desktop app, and CD- key MUST NOT log in to Reseller Portal
r=await request('/api/validate',{key:rslA.key,deviceId:one},{ip:'198.51.100.70'});
assert.equal(r.parsed.status,'invalid','RS- reseller key must be rejected by customer /api/validate');
r=await resellerReq('/api/reseller/login',{key:batchA.parsed.key},'',{ip:'198.51.100.70'});
assert.equal(r.response.status,401,'CD- customer key must be rejected by /api/reseller/login');

// Disallowed Origin rejected with 403; allowed reseller origin gets exact CORS header
r=await resellerReq('/api/reseller/login',{key:rslA.key},'',{origin:'https://evil.example',ip:'198.51.100.71'});
assert.equal(r.response.status,403,'Disallowed origin must be blocked on /api/reseller/*');
r=await resellerReq('/api/reseller/login',{key:rslA.key},'',{ip:'198.51.100.71'});
assert.equal(r.response.status,200);
assert.equal(r.response.headers.get('access-control-allow-origin'),rslOrigin,'Scoped CORS must echo exact allowed origin');
assert.ok(r.parsed.token,'Reseller login must return Bearer token');
assert.equal(r.parsed.remember,false,'Default reseller login must not extend to 30-day remembered session');
assert.ok(Date.parse(r.parsed.expiresAt)-Date.now()<=9*3600*1000,'Default reseller login must expire within ~8 hours');
assert.equal(r.parsed.pointsConfig.tier30Days,10,'Default 30-day rate must be 10 points');
let tokenA=r.parsed.token;

r=await resellerReq('/api/reseller/login',{key:rslB.key,remember:true},'',{ip:'198.51.100.72'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.remember,true,'Remembered reseller login must echo remember=true');
assert.ok(Date.parse(r.parsed.expiresAt)-Date.now()>25*86400*1000,'Remembered reseller login must issue 30-day token');
const tokenB=r.parsed.token;

// Policy cap enforcement on Reseller A (max 90d, max 2 devices, allowLifetime=false, 45 points)
r=await resellerReq('/api/reseller/create-license',{label:'Too Long',maxDevices:1,days:365},tokenA);
assert.equal(r.response.status,400,'Days above reseller maxDaysPerKey must fail');
r=await resellerReq('/api/reseller/create-license',{label:'No Lifetime',maxDevices:1,days:0},tokenA);
assert.equal(r.response.status,403,'Lifetime key when allowLifetime=false must fail');
r=await resellerReq('/api/reseller/create-license',{label:'Too Many Devices',maxDevices:5,days:30},tokenA);
assert.equal(r.response.status,400,'Devices above reseller maxDevicesPerKey must fail');

// Dynamic points deduction:
// Client One: 30 days, 2 devices -> 10 base + 5 extra PC (50%) = 15 points (45 - 15 = 30 remaining)
r=await resellerReq('/api/reseller/create-license',{label:'Client One',maxDevices:2,days:30},tokenA);
assert.equal(r.response.status,200);
assert.match(r.parsed.key,/^CD-[A-Za-z0-9_-]{32}$/);
assert.equal(r.parsed.pointsCharged,15,'30d 2-device key must deduct 15 points');
assert.equal(r.parsed.reseller.pointsRemaining,30);
const rslCust1=r.parsed;

// Client Two: 60 days (31-90d tier), 1 device -> 25 points (30 - 25 = 5 remaining)
r=await resellerReq('/api/reseller/create-license',{label:'Client Two',maxDevices:1,days:60},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.pointsCharged,25,'60d 1-device key must deduct 25 points');
assert.equal(r.parsed.reseller.pointsRemaining,5);

// Client Three: 30 days (10 pts) rejected because only 5 points remain
r=await resellerReq('/api/reseller/create-license',{label:'Client Three Too Expensive',maxDevices:1,days:30},tokenA);
assert.equal(r.response.status,403,'Insufficient points must block higher-cost license');

// Upgrading Client Two from 60d/1PC (25 pts) to 60d/2PC (38 pts, delta 13 pts) blocked because only 5 pts remain
r=await resellerReq('/api/reseller/edit-license',{id:r.parsed.id||rslCust1.id,enabled:true,maxDevices:2,days:90,message:''},tokenA);
assert.equal(r.response.status,403,'Upgrade requiring more points than remaining must be rejected');

// Client Three: 7 days, 1 device (3 pts) SUCCEEDS with 5 points remaining -> leaves 2 points!
r=await resellerReq('/api/reseller/create-license',{label:'Client Trial 7d',maxDevices:1,days:7},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.pointsCharged,3);
assert.equal(r.parsed.reseller.pointsRemaining,2);

// Admin customizes points config -> immediately applies to reseller pricing
r=await request('/api/admin/reseller-points-save',{config:{tier7Days:4,tier30Days:12,tier90Days:30,tier180Days:55,tier365Days:90,lifetimePoints:200,extraDevicePercent:50}});
assert.equal(r.response.status,200);
assert.equal(r.parsed.pointsConfig.tier30Days,12);
// Reset back to defaults for clean verification
r=await request('/api/admin/reseller-points-save',{config:{tier7Days:3,tier30Days:10,tier90Days:25,tier180Days:45,tier365Days:80,lifetimePoints:150,extraDevicePercent:50}});
assert.equal(r.response.status,200);

// Reseller-issued CD- key validates cleanly on customer app with Ed25519 proof
r=await request('/api/validate',{key:rslCust1.key,deviceId:one,nonce:'11112222333344445555666677778888'},{ip:'198.51.100.73'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.status,'active');
assert.ok(r.parsed.proof,'Reseller-issued customer key must produce valid Ed25519 proof');

// Customer submits reset request on Reseller A's key
r=await request('/api/reset-request',{key:rslCust1.key,deviceId:one,reason:'Upgraded my editing workstation'},{ip:'198.51.100.73'});
assert.equal(r.response.status,200);
const rslResetId=r.parsed.resetRequest.id;

// Strict cross-tenant isolation: Reseller B cannot view, edit, remove devices, or resolve resets on Reseller A's or Admin's keys
r=await resellerReq('/api/reseller/dashboard',{},tokenB);
assert.equal(r.response.status,200);
assert.equal(r.parsed.licenses.length,0,'Reseller B must not see Reseller A or Admin licenses');
assert.equal(r.parsed.resetRequests.length,0,'Reseller B must not see other reset requests');

r=await resellerReq('/api/reseller/edit-license',{id:rslCust1.id,enabled:false,maxDevices:1,days:30,message:'hack'},tokenB);
assert.equal(r.response.status,404,'Reseller B must not edit Reseller A customer key');
r=await resellerReq('/api/reseller/edit-license',{id:batchA.parsed.id,enabled:false,maxDevices:1,days:30,message:'hack'},tokenB);
assert.equal(r.response.status,404,'Reseller B must not edit Admin customer key');
r=await resellerReq('/api/reseller/remove-device',{id:rslCust1.id,deviceId:one},tokenB);
assert.equal(r.response.status,404,'Reseller B must not remove device from Reseller A key');
r=await resellerReq('/api/reseller/resolve-reset',{requestId:rslResetId,decision:'approved',note:'nope'},tokenB);
assert.equal(r.response.status,404,'Reseller B must not resolve Reseller A reset request');

// Reseller A sees their own 3 keys (with decrypted license_key) + 1 reset request, approves reset (clears devices)
r=await resellerReq('/api/reseller/dashboard',{},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.licenses.length,3);
assert.equal(r.parsed.licenses.find(x=>x.id===rslCust1.id).license_key,rslCust1.key,'Reseller dashboard must display saved CD- key for owned customer licenses');
assert(!JSON.stringify(r.parsed).includes('key_cipher'),'Raw key_cipher must not be exposed to reseller dashboard');
assert.equal(r.parsed.resetRequests.length,1);
r=await resellerReq('/api/reseller/resolve-reset',{requestId:rslResetId,decision:'approved',note:'Approved by Partner Studio A'},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.status,'approved');
r=await request('/api/license-info',{key:rslCust1.key,deviceId:one},{ip:'198.51.100.73'});
assert.equal(r.parsed.activeDevices,0,'Reseller approval must clear customer devices');
assert.equal(r.parsed.resetRequest.adminNote,'Approved by Partner Studio A');

// Admin tops up Reseller A to 100 points, then Reseller A upgrades Client One from 30d/2PC (15 pts) -> 90d/2PC (38 pts, delta = 23 pts)
r=await request('/api/admin/resellers-edit',{id:rslA.id,name:'Partner Studio A',contact:'@studioA',pointsTotal:100,maxDaysPerKey:90,allowLifetime:false,maxDevicesPerKey:2,days:365,enabled:true,message:''});
assert.equal(r.response.status,200);
r=await resellerReq('/api/reseller/edit-license',{id:rslCust1.id,enabled:true,maxDevices:2,days:90,message:''},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.pointsCharged,23,'Upgrading 30d/2PC (15 pts) to 90d/2PC (38 pts) must charge 23 delta points');
assert.equal(r.parsed.reseller.pointsUsed,66,'Total spent: 15 + 25 + 3 + 23 = 66 points');

// Admin rotates Reseller A's RS- key -> old key & old Bearer session instantly rejected (401), new key works
r=await request('/api/admin/resellers-rotate-key',{id:rslA.id});
assert.equal(r.response.status,200);
const rotatedKeyA=r.parsed.key;
assert.notEqual(rotatedKeyA,rslA.key);
r=await resellerReq('/api/reseller/dashboard',{},tokenA);
assert.equal(r.response.status,401,'Old reseller Bearer session must be invalidated on key rotation');
r=await resellerReq('/api/reseller/login',{key:rslA.key},'',{ip:'198.51.100.74'});
assert.equal(r.response.status,401,'Old RS- key must stop working after rotation');
r=await resellerReq('/api/reseller/login',{key:rotatedKeyA},'',{ip:'198.51.100.74'});
assert.equal(r.response.status,200);
tokenA=r.parsed.token;
// Admin list shows updated decrypted RS- key after rotation
r=await request('/api/admin/resellers-list');
assert.equal(r.parsed.resellers.find(x=>x.id===rslA.id).licenseKey,rotatedKeyA,'Admin resellers list must reflect rotated RS- key');

// Regenerate customer key (admin + reseller) preserves exact remaining time, invalidates old key, charges 0 reseller points, and enforces isolation
const [cust1Before]=store.sql.exec('SELECT * FROM licenses WHERE id=?',rslCust1.id);
assert.ok(cust1Before,'Reseller A customer license must exist');
// Activate rslCust1 on a device so expires_at is populated, then regenerate via reseller A
r=await request('/api/validate',{key:rslCust1.key,deviceId:one},{ip:'198.51.100.75'});
assert.equal(r.parsed.status,'active');
const originalExpiresAt=r.parsed.expiresAt;
assert.ok(originalExpiresAt,'Activated customer license must have expiresAt');

// Reseller B MUST NOT be able to regenerate Reseller A's customer license
r=await resellerReq('/api/reseller/regenerate-key',{id:rslCust1.id},tokenB);
assert.equal(r.response.status,404,'Reseller B must not regenerate Reseller A customer key');

// Reseller A regenerates their own customer license (default clearDevices=false) -> new CD- key, same expiresAt, same devices, 0 pts charged, old key rejected
const ptsBeforeRegen=(await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed.reseller.pointsRemaining;
r=await resellerReq('/api/reseller/regenerate-key',{id:rslCust1.id},tokenA);
assert.equal(r.response.status,200);
assert.match(r.parsed.key,/^CD-[A-Za-z0-9_-]{32}$/);
assert.notEqual(r.parsed.key,rslCust1.key,'Regenerated key must differ from previous key');
assert.equal(r.parsed.expiresAt,originalExpiresAt,'Regenerated key must preserve exact expiresAt remaining time');
assert.equal(r.parsed.deviceCount,1,'Default regenerate must keep registered devices intact');
assert.equal(r.parsed.devicesCleared,false);
const regenKeyReseller=r.parsed.key;
const dashAfterRegen=(await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed;
assert.equal(dashAfterRegen.reseller.pointsRemaining,ptsBeforeRegen,'Regenerating a customer key must charge 0 points');
assert.equal(dashAfterRegen.licenses.find(x=>x.id===rslCust1.id).license_key,regenKeyReseller,'Dashboard must show newly regenerated CD- key');
r=await request('/api/validate',{key:rslCust1.key,deviceId:one},{ip:'198.51.100.75'});
assert.equal(r.parsed.status,'invalid','Old customer key must stop working immediately after regeneration');
r=await request('/api/validate',{key:regenKeyReseller,deviceId:one},{ip:'198.51.100.75'});
assert.equal(r.parsed.status,'active','New regenerated key must activate cleanly on the same device');
assert.equal(r.parsed.expiresAt,originalExpiresAt,'New regenerated key must report identical remaining expiry');

// Reseller A regenerates with clearDevices=true -> clears old devices while STILL keeping exact expiresAt and charging 0 pts
r=await resellerReq('/api/reseller/regenerate-key',{id:rslCust1.id,clearDevices:true},tokenA);
assert.equal(r.response.status,200);
assert.equal(r.parsed.expiresAt,originalExpiresAt,'clearDevices regenerate must still preserve exact expiresAt');
assert.equal(r.parsed.deviceCount,0,'clearDevices=true must clear registered devices');
assert.equal(r.parsed.devicesCleared,true);
const regenKeyCleared=r.parsed.key;
assert.equal((await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed.reseller.pointsRemaining,ptsBeforeRegen,'clearDevices regenerate must charge 0 points');
r=await request('/api/validate',{key:regenKeyCleared,deviceId:two},{ip:'198.51.100.75'});
assert.equal(r.parsed.status,'active','Cleared regenerated key must activate cleanly on a replacement PC');
assert.equal(r.parsed.expiresAt,originalExpiresAt,'Replacement PC must inherit exact remaining expiry');

// Admin regenerates customer key -> new CD- key, preserves exact expiresAt, updates encrypted vault
r=await request('/api/admin/regenerate-key',{id:rslCust1.id});
assert.equal(r.response.status,200);
assert.match(r.parsed.key,/^CD-[A-Za-z0-9_-]{32}$/);
assert.notEqual(r.parsed.key,regenKeyCleared);
assert.equal(r.parsed.expiresAt,originalExpiresAt,'Admin regenerate must preserve exact expiresAt');
assert.equal(r.parsed.deviceCount,1,'Admin regenerate without clearDevices keeps device count');
assert.equal(r.parsed.devicesCleared,false);
const regenKeyAdmin=r.parsed.key;
r=await request('/api/admin/list');
assert.equal(r.parsed.licenses.find(x=>x.id===rslCust1.id).license_key,regenKeyAdmin,'Admin list must reflect regenerated CD- key');
assert.equal((await request('/api/validate',{key:regenKeyCleared,deviceId:two},{ip:'198.51.100.75'})).parsed.status,'invalid');
assert.equal((await request('/api/validate',{key:regenKeyAdmin,deviceId:two},{ip:'198.51.100.75'})).parsed.status,'active');

// Admin regenerates with clearDevices=true -> clears devices while keeping expiresAt intact
r=await request('/api/admin/regenerate-key',{id:rslCust1.id,clearDevices:true});
assert.equal(r.response.status,200);
assert.equal(r.parsed.expiresAt,originalExpiresAt);
assert.equal(r.parsed.deviceCount,0);
assert.equal(r.parsed.devicesCleared,true);

// Per-license clip download tracking: valid increments, playlist batch counts, access/bounds checks, Admin & Reseller visibility, and preservation across key regeneration
const dlKeyBefore=r.parsed.key;
r=await request('/api/validate',{key:dlKeyBefore,deviceId:one},{ip:'198.51.100.76'});
assert.equal(r.parsed.status,'active');
// Initial count is 0 on both Admin list and Reseller dashboard
assert.equal((await request('/api/admin/list')).parsed.licenses.find(x=>x.id===rslCust1.id).download_count,0);
assert.equal((await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed.licenses.find(x=>x.id===rslCust1.id).download_count,0);
// Invalid counts (0, 51, non-integer) rejected with 400
assert.equal((await request('/api/download-event',{key:dlKeyBefore,deviceId:one,count:0},{ip:'198.51.100.76'})).response.status,400,'Zero download count must be rejected');
assert.equal((await request('/api/download-event',{key:dlKeyBefore,deviceId:one,count:51},{ip:'198.51.100.76'})).response.status,400,'Count above 50 must be rejected');
assert.equal((await request('/api/download-event',{key:dlKeyBefore,deviceId:one,count:1.5},{ip:'198.51.100.76'})).response.status,400,'Fractional count must be rejected');
// Unregistered device rejected with 403
assert.equal((await request('/api/download-event',{key:dlKeyBefore,deviceId:two,count:1},{ip:'198.51.100.76'})).response.status,403,'Unregistered device must not increment download count');
// Default single clip download increments by 1
r=await request('/api/download-event',{key:dlKeyBefore,deviceId:one},{ip:'198.51.100.76'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.ok,true);
assert.equal(r.parsed.downloadCount,1);
assert.ok(r.parsed.lastDownloadAt,'lastDownloadAt must be recorded');
// Playlist download of 4 clips increments to 5 (including whitespace-padded key resilience)
r=await request('/api/download-event',{key:'  '+dlKeyBefore+'  ',deviceId:one,count:4},{ip:'198.51.100.76'});
assert.equal(r.response.status,200);
assert.equal(r.parsed.downloadCount,5);
const expectedLastDownloadAt=r.parsed.lastDownloadAt;
// /api/license-info also reflects live downloadCount and lastDownloadAt
const licInfoAfterDl=await request('/api/license-info',{key:' '+dlKeyBefore+' ',deviceId:one},{ip:'198.51.100.76'});
assert.equal(licInfoAfterDl.response.status,200);
assert.equal(licInfoAfterDl.parsed.downloadCount,5,'/api/license-info must expose live downloadCount');
assert.equal(licInfoAfterDl.parsed.lastDownloadAt,expectedLastDownloadAt);
// Visible in both Admin list and Reseller dashboard
const adminDlLic=(await request('/api/admin/list')).parsed.licenses.find(x=>x.id===rslCust1.id);
assert.equal(adminDlLic.download_count,5,'Admin panel API must expose per-license download_count');
assert.equal(adminDlLic.last_download_at,expectedLastDownloadAt);
const resellerDlLic=(await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed.licenses.find(x=>x.id===rslCust1.id);
assert.equal(resellerDlLic.download_count,5,'Reseller dashboard API must expose per-license download_count');
assert.equal(resellerDlLic.last_download_at,expectedLastDownloadAt);
// Regenerating key preserves download_count and last_download_at
const afterDlRegen=await resellerReq('/api/reseller/regenerate-key',{id:rslCust1.id},tokenA);
assert.equal(afterDlRegen.response.status,200);
const postRegenDlLic=(await resellerReq('/api/reseller/dashboard',{},tokenA)).parsed.licenses.find(x=>x.id===rslCust1.id);
assert.equal(postRegenDlLic.download_count,5,'Regenerating license key must preserve download_count');
assert.equal(postRegenDlLic.last_download_at,expectedLastDownloadAt);
// Disabled license cannot increment download_count
r=await request('/api/admin/edit',{id:rslCust1.id,enabled:false,maxDevices:2,days:90,message:'Paused'});
assert.equal(r.response.status,200);
assert.equal((await request('/api/download-event',{key:afterDlRegen.parsed.key,deviceId:one,count:1},{ip:'198.51.100.76'})).response.status,403,'Disabled license must not record downloads');
r=await request('/api/admin/edit',{id:rslCust1.id,enabled:true,maxDevices:2,days:90,message:''});
assert.equal(r.response.status,200);

// Admin disables Reseller A -> active Bearer token immediately rejected (401)
r=await request('/api/admin/resellers-edit',{id:rslA.id,name:'Partner Studio A',contact:'@studioA',pointsTotal:100,maxDaysPerKey:90,allowLifetime:false,maxDevicesPerKey:2,days:365,enabled:false,message:'Paused for billing review'});
assert.equal(r.response.status,200);
r=await resellerReq('/api/reseller/dashboard',{},tokenA);
assert.equal(r.response.status,401,'Disabled reseller session must be rejected immediately');

// Admin favicon route and CSP img-src self
const favRes=await worker.fetch(new Request('https://license.example/favicon.svg'),env);
assert.equal(favRes.status,200);
assert.match(favRes.headers.get('content-type')||'',/image\/svg\+xml/);
const favSvg=await favRes.text();
assert.ok(favSvg.includes('#5941c1')&&favSvg.includes('M12 4v11'),'Favicon SVG must match the admin purple brand mark');
const adminPageRes=await worker.fetch(new Request('https://license.example/'),env);
assert.match(adminPageRes.headers.get('content-security-policy')||'',/img-src 'self'/);
assert.ok((await adminPageRes.text()).includes('href="/favicon.svg"'),'Admin HTML must link /favicon.svg');

// Custom domain sibling CORS (reseller.<domain> <-> admin.<domain>) + shared-suffix rejection
const customPreOk=await worker.fetch(new Request('https://admin.clipdownloader.app/api/reseller/login',{method:'OPTIONS',headers:{origin:'https://reseller.clipdownloader.app'}}),env);
assert.equal(customPreOk.status,204,'Sibling custom reseller subdomain must pass CORS preflight');
assert.equal(customPreOk.headers.get('access-control-allow-origin'),'https://reseller.clipdownloader.app');
const customPreMultiTld=await worker.fetch(new Request('https://admin.mybrand.com.ph/api/reseller/login',{method:'OPTIONS',headers:{origin:'https://reseller.mybrand.com.ph'}}),env);
assert.equal(customPreMultiTld.status,204,'Sibling custom multi-part TLD domain must pass CORS preflight');
const customPreEvilSub=await worker.fetch(new Request('https://admin.clipdownloader.app/api/reseller/login',{method:'OPTIONS',headers:{origin:'https://evil.clipdownloader.app'}}),env);
assert.equal(customPreEvilSub.status,403,'Unknown subdomain on custom domain must be blocked');
const customPreHttp=await worker.fetch(new Request('https://admin.clipdownloader.app/api/reseller/login',{method:'OPTIONS',headers:{origin:'http://reseller.clipdownloader.app'}}),env);
assert.equal(customPreHttp.status,403,'Non-HTTPS custom domain origin must be blocked');
const customPreSharedSuffix=await worker.fetch(new Request('https://admin.com.ph/api/reseller/login',{method:'OPTIONS',headers:{origin:'https://reseller.com.ph'}}),env);
assert.equal(customPreSharedSuffix.status,403,'Shared public suffix must never be treated as a custom root domain');

// Session heartbeat, signed dynamic runtime policy, and signed update manifest checks
env.ENGINE_SHA256='a1b2c3d4'.repeat(8);
env.ENGINE_MAX_FRAGMENTS='3';
const hbNonce='abcdef0123456789abcdef0123456789';
r=await request('/api/session/heartbeat',{key:unlimited,deviceId:one},{ip:'192.0.2.25'});
assert.equal(r.response.status,400,'Heartbeat without nonce must fail');
r=await request('/api/session/heartbeat',{key:unlimited,deviceId:two,nonce:hbNonce,appVersion:'2.0.1'},{ip:'192.0.2.25'});
assert.equal(r.response.status,403,'Heartbeat for unregistered device must fail');
assert.equal(r.parsed.status,'device_removed');
env.MIN_APP_VERSION='2.5.0';
r=await request('/api/session/heartbeat',{key:unlimited,deviceId:one,nonce:hbNonce,appVersion:'2.0.1'},{ip:'192.0.2.25'});
assert.equal(r.response.status,426,'Outdated client heartbeat must return 426 update_required');
assert.equal(r.parsed.status,'update_required');
delete env.MIN_APP_VERSION;
r=await request('/api/session/heartbeat',{key:unlimited,deviceId:one,nonce:hbNonce,appVersion:'2.0.1'},{ip:'192.0.2.25'});
assert.equal(r.response.status,200,'Active registered device heartbeat must succeed');
assert.ok(r.parsed.proof&&r.parsed.runtimePolicy,'Heartbeat must return signed proof and runtimePolicy');
const rp=r.parsed.runtimePolicy;
assert.equal(rp.version,1);
assert.equal(rp.mode,'licensed');
assert.equal(rp.engineSha256,'a1b2c3d4'.repeat(8));
assert.equal(rp.maxFragments,3);
const rpCanonical=`clip-policy-v1|${hbNonce}|${one}|${rp.mode}|${rp.issuedAt}|${rp.expiresAt}|${rp.engineSha256||''}|${rp.maxFragments}|${rp.formatH264}|${rp.formatStandard}`;
const rpSigBytes=Uint8Array.from(atob(rp.signature),c=>c.charCodeAt(0));
assert.equal(await crypto.subtle.verify('Ed25519',pubVerifyKey,rpSigBytes,new TextEncoder().encode(rpCanonical)),true,'Signed runtimePolicy must verify with Ed25519');
assert.equal(await crypto.subtle.verify('Ed25519',pubVerifyKey,rpSigBytes,new TextEncoder().encode(rpCanonical.replace('a1b2c3d4'.repeat(8),'0'.repeat(64)))),false,'Tampered engineSha256 in runtimePolicy must fail verification');
delete env.ENGINE_SHA256;
delete env.ENGINE_MAX_FRAGMENTS;

// Signed update manifest (latest-v2.json) verification and tamper rejection
const rawPubB64=btoa(String.fromCharCode(...rawPub));
const sampleManifest={version:'2.1.0',notes:'Security hardening release',pub_date:'2026-11-23T12:00:00Z',engineSha256:'e'.repeat(64),platforms:{'windows-x86_64':{signature:'minisig',url:'https://autodownloader-r2.digital-world-9896a4.workers.dev/v2/packages/Clip-Downloader_2.1.0.exe'}}};
const signedManifest=await signUpdateManifest(sampleManifest,env.LICENSE_SIGNING_PRIVATE_KEY);
assert.equal(signedManifest.manifestVersion,1);
assert.equal(await verifyUpdateManifest(signedManifest,rawPubB64),true,'Valid signed update manifest must verify');
assert.equal(await verifyUpdateManifest({...signedManifest,version:'2.0.1'},rawPubB64),false,'Downgraded version in manifest must fail signature check');
assert.equal(await verifyUpdateManifest({...signedManifest,engineSha256:'f'.repeat(64)},rawPubB64),false,'Swapped engineSha256 in manifest must fail signature check');
assert.equal(await verifyUpdateManifest({...signedManifest,platforms:{'windows-x86_64':{signature:'minisig',url:'https://evil.example/payload.exe'}}},rawPubB64),false,'Swapped installer URL in manifest must fail signature check');

delete env.LICENSE_SIGNING_PRIVATE_KEY;

// Edge Security Stack Tests: Hardened Headers, Edge L7 WAF, SafeLine Origin-Lock, CrowdSec Bouncer & Behavioral Auto-Ban
const healthRes=await worker.fetch(new Request(origin+'/health'),env);
assert.equal(healthRes.status,200);
assert.match(healthRes.headers.get('strict-transport-security')||'',/max-age=31536000/);
assert.equal(healthRes.headers.get('x-content-type-options'),'nosniff');
assert.equal(healthRes.headers.get('x-frame-options'),'DENY');
assert.match(healthRes.headers.get('permissions-policy')||'',/camera=\(\)/);

// Edge L7 WAF blocks SQLi, XSS, SSRF metadata probes, JNDI injection, and exploit scanner User-Agents
const sqliRes=await request('/api/validate',{key:"CD-probe' UNION SELECT * FROM licenses --",deviceId:one},{ip:'198.51.100.200'});
assert.equal(sqliRes.response.status,403,'SQLi payload must be blocked by Edge L7 WAF');
const xssRes=await request('/api/validate',{key:'<script>alert(1)</script>',deviceId:one},{ip:'198.51.100.200'});
assert.equal(xssRes.response.status,403,'XSS payload must be blocked by Edge L7 WAF');
const ssrfRes=await worker.fetch(new Request(origin+'/api/public/site?next=http://169.254.169.254/latest/meta-data/',{headers:{'cf-connecting-ip':'198.51.100.200'}}),env);
assert.equal(ssrfRes.status,403,'SSRF cloud metadata probe must be blocked by Edge L7 WAF');
const jndiRes=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-connecting-ip':'198.51.100.200','user-agent':'${jndi:ldap://evil.invalid/a}'}}),env);
assert.equal(jndiRes.status,403,'JNDI header probe must be blocked by Edge L7 WAF');
const scannerUaRes=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-connecting-ip':'198.51.100.200','user-agent':'sqlmap/1.8.4#stable'}}),env);
assert.equal(scannerUaRes.status,403,'Exploit scanner User-Agent must be blocked by Edge L7 WAF');

// 5 strikes from 198.51.100.200 triggered automatic 1-hour behavioral IP ban -> even benign requests are now blocked!
const quarantinedRes=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-connecting-ip':'198.51.100.200','user-agent':'Mozilla/5.0'}}),env);
assert.equal(quarantinedRes.status,403,'IP with 5 WAF strikes must be behaviorally auto-banned');
assert.ok(Number(quarantinedRes.headers.get('retry-after'))>0,'Auto-banned IP must receive Retry-After header');

// CrowdSec KV Bouncer integration blocks listed malicious IPs immediately
env.CROWDSEC_KV={async get(k){return k==='203.0.113.250'?'ban':null;}};
const csBlocked=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-connecting-ip':'203.0.113.250'}}),env);
assert.equal(csBlocked.status,403,'CrowdSec KV banned IP must be rejected with 403');
const csClean=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'cf-connecting-ip':'203.0.113.251'}}),env);
assert.equal(csClean.status,200,'Non-listed IP must pass CrowdSec KV check');
delete env.CROWDSEC_KV;

// SafeLine Origin-Lock blocks direct origin bypass when SAFELINE_ORIGIN_SECRET is configured (while allowing /health)
env.SAFELINE_ORIGIN_SECRET='safeline-origin-lock-test-secret-0123456789';
const slHealth=await worker.fetch(new Request(origin+'/health'),env);
assert.equal(slHealth.status,200,'Health endpoint must stay reachable for uptime probes');
const slDirectBypass=await worker.fetch(new Request(origin+'/api/public/site'),env);
assert.equal(slDirectBypass.status,403,'Direct request without X-SafeLine-Origin-Secret must be blocked');
const slWrongSecret=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'x-safeline-origin-secret':'wrong-secret-value'}}),env);
assert.equal(slWrongSecret.status,403,'Wrong SafeLine origin secret must be rejected');
const slValid=await worker.fetch(new Request(origin+'/api/public/site',{headers:{'x-safeline-origin-secret':env.SAFELINE_ORIGIN_SECRET}}),env);
assert.equal(slValid.status,200,'Valid SafeLine gateway header must pass origin lock');
delete env.SAFELINE_ORIGIN_SECRET;

console.log('PASS login rate limiting, secure cookie, CSRF, hashed keys, expiry, device limits/concurrency/reset, IP, revocation, unlimited keys, referrals, separate RS- reseller keys/isolation/rotation, custom-domain CORS, Ed25519 proofs, runtime policy heartbeats, signed update manifests, Edge L7 WAF, SafeLine origin-lock, CrowdSec bouncer and behavioral auto-ban');



