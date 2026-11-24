'use strict';
const $ = id => document.getElementById(id);
let currentLicenses=[], currentDevices=[], currentResets=[], currentResellers=[], currentPointsConfig=null, currentSite=null, currentReferral=null, currentReferralSummary=null, supportedCurrencies=['USD','EUR','GBP','PHP','JPY','INR','AUD','CAD','SGD'], activeAdminTab='licenses', newKey='', newResellerKey='', flashTimer, savingAll=false, savingSite=false, savingReferrals=false, savingPoints=false, siteDirty=false, referralDirty=false;
const drafts = new Map(), expandedIds = new Set(), expandedResellerIds = new Set();
let pendingRegenLicenseId = null, pendingRegenClearDevices = false, pendingRegenResellerId = null, lastRegenLicenseId = null, lastRegenResellerId = null, newKeyMessage = '', newResellerMessage = '';
function node(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x}
async function copyText(text,label){try{await navigator.clipboard.writeText(text);announce(label+' copied.')}catch{const a=document.createElement('textarea');a.value=text;a.setAttribute('readonly','');a.style.position='fixed';a.style.opacity='0';document.body.appendChild(a);a.select();const ok=document.execCommand('copy');a.remove();announce(ok?label+' copied.':'Select the key and copy it manually.',!ok)}}
function announce(message,isError){const box=$('feedback');clearTimeout(flashTimer);box.textContent=message;box.classList.toggle('error',!!isError);box.hidden=false;flashTimer=setTimeout(()=>box.hidden=true,7000)}
function clearDrafts(){drafts.clear();updateSaveBar()}
function setSiteDirty(dirty){
  siteDirty=!!dirty;
  const st=$('site-sync-status');
  if(!st)return;
  st.classList.toggle('unsaved',siteDirty);
  st.textContent=siteDirty?'Unsaved website changes':(currentSite&&currentSite.updatedAt?'Synced to main website':'Ready to sync');
}
function setReferralDirty(dirty){
  referralDirty=!!dirty;
  const note=$('ref-updated-note');
  if(!note)return;
  if(referralDirty){
    note.textContent='Unsaved referral reward changes — click Save referral rewards to apply.';
  }else if(currentReferral&&currentReferral.updatedAt){
    note.textContent='Last updated '+dateTime(currentReferral.updatedAt,'just now')+' · Synced to desktop app and website';
  }else{
    note.textContent='Each new Windows PC gets a unique REF-XXXXXX code automatically.';
  }
}
function setAdminTab(tab){
  activeAdminTab=tab;
  const isLic=tab==='licenses', isRsl=tab==='resellers', isSite=tab==='website';
  if($('licenses-panel'))$('licenses-panel').hidden=!isLic;
  if($('resellers-panel'))$('resellers-panel').hidden=!isRsl;
  if($('website-panel'))$('website-panel').hidden=!isSite;
  if($('new-license'))$('new-license').hidden=!isLic;
  if($('new-reseller'))$('new-reseller').hidden=!isRsl;
  if($('tab-licenses')){$('tab-licenses').classList.toggle('active',isLic);$('tab-licenses').setAttribute('aria-selected',String(isLic))}
  if($('tab-resellers')){$('tab-resellers').classList.toggle('active',isRsl);$('tab-resellers').setAttribute('aria-selected',String(isRsl))}
  if($('tab-website')){$('tab-website').classList.toggle('active',isSite);$('tab-website').setAttribute('aria-selected',String(isSite))}
}
function showLogin(){ $('loading').hidden=true;$('manage').hidden=true;$('logout').hidden=true;$('signin-view').hidden=false;$('licenses').replaceChildren();if($('reset-list'))$('reset-list').replaceChildren();if($('resellers-list'))$('resellers-list').replaceChildren();currentLicenses=[];currentDevices=[];currentResets=[];currentResellers=[];currentSite=null;siteDirty=false;referralDirty=false;expandedIds.clear();expandedResellerIds.clear();clearDrafts() }
function showDashboard(){ $('loading').hidden=true;$('signin-view').hidden=true;$('manage').hidden=false;$('logout').hidden=false;setAdminTab(activeAdminTab);updateSaveBar() }
async function call(path,data){let response;try{response=await fetch('/api/admin/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data||{})})}catch(e){throw Error('Unable to reach the server. Check your connection and try again.')};let result;try{result=await response.json()}catch(e){throw Error('The server returned an unexpected response. Try again.')};if(!response.ok){if(response.status===401&&path!=='login'){showLogin();throw Error('Your session has ended. Please sign in again.')}throw Error(result.error||'The request failed. Please try again.')}return result}
function button(text,cls,click){const b=node('button',text,'button '+cls);b.type='button';b.addEventListener('click',click);return b}
function date(value,fallback){if(!value)return fallback;const d=new Date(value);return isNaN(d.getTime())?value:d.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})}
function field(text,control,cls){const label=node('label',undefined,cls);label.append(document.createTextNode(text),control);return label}
function getStatus(license){if(!license.enabled)return ['Disabled','disabled'];if(license.expires_at&&Date.parse(license.expires_at)<=Date.now())return ['Expired','expired'];return ['Enabled','enabled']}
function isDraftDirty(license,draft){return draft.maxDevices!==String(license.max_devices)||draft.days!==String(license.days)||draft.message!==(license.message||'')||draft.enabled!==!!license.enabled}
function updateSaveBar(){
  const bar=$('save-bar'), status=$('save-status'), saveBtn=$('save-all'), discardBtn=$('discard-all');
  if(!bar)return;
  const count=drafts.size;
  bar.classList.toggle('dirty',count>0);
  if(savingAll){
    status.textContent='Saving changes…';
    saveBtn.disabled=true;
    saveBtn.textContent='Saving…';
    discardBtn.hidden=true;
    return;
  }
  if(count===0){
    status.textContent='All changes saved';
    saveBtn.disabled=true;
    saveBtn.textContent='Save all changes';
    discardBtn.hidden=true;
  }else{
    status.textContent=count===1?'1 license has unsaved changes':count+' licenses have unsaved changes';
    saveBtn.disabled=false;
    saveBtn.textContent='Save all changes ('+count+')';
    discardBtn.hidden=false;
  }
}
function dateTime(value,fallback){if(!value)return fallback;const d=new Date(value);return isNaN(d.getTime())?value:d.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}
function formatRemainingMs(expiresAt){
  if(!expiresAt)return 'Lifetime';
  const ms=Date.parse(expiresAt)-Date.now();
  if(isNaN(ms))return '—';
  if(ms<=0)return 'Expired';
  const totalMins=Math.ceil(ms/60000);
  const d=Math.floor(totalMins/1440), h=Math.floor((totalMins%1440)/60), m=totalMins%60;
  if(d>=1)return h>0?d+'d '+h+'h left':d+'d left';
  if(h>=1)return m>0?h+'h '+m+'m left':h+'h left';
  return totalMins<=1?'< 1m left':totalMins+'m left';
}
function formatClipsCount(n){const c=Math.max(0,Math.floor(Number(n||0)));return c.toLocaleString()+(c===1?' clip':' clips')}
function formatLicenseRemaining(lic){
  const days=Number(lic.days||0);
  if(days===0)return 'Lifetime';
  if(!lic.activated_at&&!lic.expires_at)return days+(days===1?' day':' days')+' (not activated)';
  return formatRemainingMs(lic.expires_at);
}
function formatResellerRemaining(rsl){
  if(!rsl.expiresAt)return 'Lifetime';
  return formatRemainingMs(rsl.expiresAt);
}
function buildCustomerKeyMessage(info){
  const brand=(currentSite&&currentSite.brandName)||'Clip Downloader';
  const dl=(currentSite&&currentSite.downloadUrl)||'';
  const rem=formatLicenseRemaining({days:info.days,activated_at:info.activatedAt,expires_at:info.expiresAt});
  const dur=Number(info.days||0)===0?'Lifetime':info.days+(Number(info.days)===1?' day':' days');
  const maxD=Number(info.maxDevices||1);
  const lines=[
    info.isRegenerated?'Here is your replacement '+brand+' license key (your previous key has been deactivated):':'Your '+brand+' license key:',
    'License Key: '+info.key,
    'Plan: '+dur+' · '+maxD+(maxD===1?' Windows PC':' Windows PCs'),
    'Time Remaining: '+rem+(info.expiresAt?' (expires '+date(info.expiresAt,'')+')':''),
  ];
  if(info.devicesCleared)lines.push('Device Slots: Cleared and ready to activate on your PC');
  if(dl)lines.push('Windows Installer: '+dl);
  return lines.join('\n');
}
function buildResellerKeyMessage(info){
  const brand=(currentSite&&currentSite.brandName)||'Clip Downloader';
  const rem=formatResellerRemaining({expiresAt:info.expiresAt});
  const lines=[
    info.isRegenerated?'Here is your replacement '+brand+' Reseller Portal key (your previous RS- key has been deactivated):':'Your '+brand+' Reseller Portal access key:',
    'Reseller Key: '+info.key,
    'Points Remaining: '+Number(info.pointsRemaining||0)+' pts',
    'Access Remaining: '+rem+(info.expiresAt?' (expires '+date(info.expiresAt,'')+')':''),
  ];
  return lines.join('\n');
}
function renderResetRequests(){
  const list=$('reset-list'), badge=$('pending-resets-badge'), stat=$('stat-resets');
  if(!list)return;
  const pendingCount=currentResets.filter(r=>r.status==='pending').length;
  if(stat)stat.textContent=String(pendingCount);
  if(badge){badge.textContent=pendingCount+' pending';badge.hidden=pendingCount===0}
  list.replaceChildren();
  if(!currentResets.length){
    const empty=node('div',undefined,'empty');
    empty.append(node('strong','No device reset requests'),node('span','When a user asks to switch PCs from inside Clip Downloader, their reason will appear here.'));
    list.append(empty);
    return;
  }
  const ordered=[...currentResets].sort((a,b)=>{const ap=a.status==='pending'?0:1,bp=b.status==='pending'?0:1;if(ap!==bp)return ap-bp;return String(b.created_at||'').localeCompare(String(a.created_at||''))});
  for(const req of ordered){
    const lic=currentLicenses.find(x=>x.id===req.license_id);
    const item=node('article',undefined,'reset-item');
    const top=node('div',undefined,'reset-top'), titleWrap=node('div'), heading=node('div',undefined,'license-heading');
    const statusCls=req.status==='approved'?'enabled':req.status==='declined'?'disabled':'pending';
    const statusLabel=req.status==='approved'?'Approved':req.status==='declined'?'Declined':'Pending';
    heading.append(node('h3',(lic&&lic.label)||'Untitled license'),node('span',statusLabel,'badge '+statusCls));
    titleWrap.append(heading,node('p','License: '+req.license_id+' · Device: '+req.device_id.slice(0,16)+'… · Requested '+dateTime(req.created_at,'recently'),'reset-meta'));
    top.append(titleWrap);
    item.append(top,node('div',req.reason,'reset-reason'));
    if(req.status==='pending'){
      const controls=node('div',undefined,'reset-controls');
      const noteInput=document.createElement('input');noteInput.type='text';noteInput.maxLength=400;noteInput.placeholder='Optional reply shown to the user in the app';noteInput.setAttribute('aria-label','Optional reply for '+((lic&&lic.label)||req.license_id));
      const approveBtn=button('Approve & reset devices','primary',async()=>{
        approveBtn.disabled=true;declineBtn.disabled=true;
        try{await call('resolve-reset',{requestId:req.id,decision:'approved',note:noteInput.value});await refresh();announce('Device reset approved. Devices cleared and user will be notified.')}
        catch(e){announce(e.message,true);approveBtn.disabled=false;declineBtn.disabled=false}
      });
      const declineBtn=button('Decline','danger',async()=>{
        approveBtn.disabled=true;declineBtn.disabled=true;
        try{await call('resolve-reset',{requestId:req.id,decision:'declined',note:noteInput.value});await refresh();announce('Device reset request declined.')}
        catch(e){announce(e.message,true);approveBtn.disabled=false;declineBtn.disabled=false}
      });
      controls.append(noteInput,approveBtn,declineBtn);
      item.append(controls);
    }else{
      const summary='Resolved '+dateTime(req.resolved_at,'')+(req.admin_note?' · Reply: '+req.admin_note:'')+(req.notified?' · User notified':' · Waiting for user to open app');
      item.append(node('p',summary,'reset-note'));
    }
    list.append(item);
  }
}
function render(){
  renderResetRequests();
  $('stat-total').textContent=String(currentLicenses.length);$('stat-enabled').textContent=String(currentLicenses.filter(x=>!!x.enabled).length);$('stat-disabled').textContent=String(currentLicenses.filter(x=>!x.enabled).length);$('stat-devices').textContent=String(currentDevices.length);if($('stat-downloads'))$('stat-downloads').textContent=currentLicenses.reduce((sum,x)=>sum+Math.max(0,Number(x.download_count||0)),0).toLocaleString();
  const validIds=new Set(currentLicenses.map(x=>x.id));for(const id of [...drafts.keys()]){if(!validIds.has(id))drafts.delete(id)}
  const query=$('search').value.trim().toLowerCase();const list=$('licenses');list.replaceChildren();const matches=currentLicenses.filter(x=>(x.label+' '+x.id+' '+(x.license_key||'')).toLowerCase().includes(query));
  if(!matches.length){const empty=node('div',undefined,'empty');empty.append(node('strong',query?'No matching licenses':'No licenses yet'),node('span',query?'Try a different label, key, or ID.':'Create your first license to give someone access.'));list.append(empty);updateSaveBar();return}
  for(const license of matches){
    const activated=currentDevices.filter(x=>x.license_id===license.id), status=getStatus(license), savedDraft=drafts.get(license.id), isDirty=!!savedDraft;
    const article=node('article',undefined,isDirty?'license dirty':'license'), header=node('div',undefined,'license-header'), info=node('div'), heading=node('div',undefined,'license-heading');
    const unsavedBadge=node('span','Unsaved','badge unsaved');unsavedBadge.hidden=!isDirty;
    const ownerReseller=license.reseller_id?currentResellers.find(r=>r.id===license.reseller_id):null;
    heading.append(node('h3',license.label||'Untitled license'),node('span',status[0],'badge '+status[1]),unsavedBadge);
    const subParts=['ID: '+license.id];
    if(license.reseller_id)subParts.push('Issued by reseller: '+(ownerReseller?ownerReseller.name:license.reseller_id)+(Number(license.points_cost||0)>0?' ('+license.points_cost+' pts)':''));
    info.append(heading,node('p',subParts.join(' · '),'license-subtitle'));
    const details=node('div',undefined,'license-details');const isOpen=expandedIds.has(license.id);details.hidden=!isOpen;
    const editButton=button(isOpen?'Close':'Manage','secondary',()=>{details.hidden=!details.hidden;if(details.hidden)expandedIds.delete(license.id);else expandedIds.add(license.id);editButton.textContent=details.hidden?'Manage':'Close';editButton.setAttribute('aria-expanded',String(!details.hidden))});editButton.setAttribute('aria-expanded',String(isOpen));header.append(info,editButton);article.append(header);
    const remainingLabel=formatLicenseRemaining(license);
    const expiresLabel=date(license.expires_at,license.days?'On first activation':'Never');
    const durationLabel=license.days?license.days+' days':'Unlimited';
    const isJustRegen=lastRegenLicenseId===license.id;
    const keyRow=node('div',undefined,isJustRegen?'saved-key-row just-regenerated':'saved-key-row'), keyWrap=node('div'), keyActions=node('div',undefined,'saved-key-actions');
    keyWrap.append(node('span','License key','saved-key-label'));
    if(license.license_key){
      keyWrap.append(node('code',license.license_key,'saved-key-code'));
      if(isJustRegen)keyWrap.append(node('span','Regenerated · '+remainingLabel,'regen-badge'));
      keyActions.append(button('Copy key','secondary',()=>copyText(license.license_key,'License key')));
      keyActions.append(button('Copy message','secondary',()=>copyText(buildCustomerKeyMessage({key:license.license_key,label:license.label,days:license.days,maxDevices:license.max_devices,activatedAt:license.activated_at,expiresAt:license.expires_at,isRegenerated:isJustRegen}),'Customer message')));
    }else{
      keyWrap.append(node('span','Old hash cannot be recovered — regenerate to issue a new key with time remaining intact','saved-key-empty'));
    }
    const regenBtn=button('Regenerate key','secondary',()=>{
      if(pendingRegenLicenseId===license.id){pendingRegenLicenseId=null;pendingRegenClearDevices=false}
      else{pendingRegenLicenseId=license.id;pendingRegenClearDevices=false}
      render();
    });
    keyActions.append(regenBtn);
    keyRow.append(keyWrap,keyActions);
    article.append(keyRow);
    if(pendingRegenLicenseId===license.id){
      const confirmBox=node('div',undefined,'regen-confirm');
      const topRow=node('div',undefined,'regen-confirm-top');
      const msg=node('span');
      msg.append(document.createTextNode('Regenerate lost/old key for '),node('strong',license.label||license.id),document.createTextNode('? Issues a fresh CD- key with all prior license details preserved and invalidates the old key immediately.'));
      const confirmActions=node('div',undefined,'regen-confirm-actions');
      const doRegen=button('Confirm regenerate','danger',async()=>{
        doRegen.disabled=true;
        try{
          const clearDevices=activated.length>0&&pendingRegenClearDevices;
          const res=await call('regenerate-key',{id:license.id,clearDevices});
          pendingRegenLicenseId=null;
          pendingRegenClearDevices=false;
          lastRegenLicenseId=license.id;
          newKey=res.key;
          const preservedRem=formatLicenseRemaining({days:res.days,activated_at:res.activatedAt,expires_at:res.expiresAt});
          newKeyMessage=buildCustomerKeyMessage({key:res.key,label:res.label,days:res.days,maxDevices:res.maxDevices,activatedAt:res.activatedAt,expiresAt:res.expiresAt,isRegenerated:true,devicesCleared:!!res.devicesCleared});
          if($('newkey-title'))$('newkey-title').textContent='Regenerated license key · '+(license.label||license.id);
          if($('newkey-desc'))$('newkey-desc').textContent='Old key invalidated · Preserved '+preservedRem+' · '+(res.devicesCleared?'Registered devices cleared (0 / '+res.maxDevices+')':'Devices kept ('+res.deviceCount+' / '+res.maxDevices+')')+' · Saved preferences intact.';
          $('newkey').textContent=newKey;
          $('newkey-panel').hidden=false;
          await refresh();
          announce('New license key generated · Preserved '+preservedRem+(res.devicesCleared?' (devices cleared).':'.'));
        }catch(e){announce(e.message,true);doRegen.disabled=false}
      });
      const cancelRegen=button('Cancel','secondary',()=>{pendingRegenLicenseId=null;pendingRegenClearDevices=false;render()});
      confirmActions.append(doRegen,cancelRegen);
      topRow.append(msg,confirmActions);
      const detailsBar=node('div',undefined,'regen-details');
      for(const pair of [['Time remaining',remainingLabel],['Expires',expiresLabel],['Devices',activated.length+' / '+license.max_devices],['Clips downloaded',formatClipsCount(license.download_count)],['Duration',durationLabel],['Status',status[0]],['App settings','Preserved']]){
        const item=node('span');item.append(document.createTextNode(pair[0]+': '),node('strong',pair[1]));detailsBar.append(item);
      }
      confirmBox.append(topRow,detailsBar);
      if(activated.length>0){
        const optLabel=node('label',undefined,'regen-option');
        const optCheck=document.createElement('input');optCheck.type='checkbox';optCheck.checked=pendingRegenClearDevices;
        optCheck.addEventListener('change',()=>{pendingRegenClearDevices=optCheck.checked});
        optLabel.append(optCheck,document.createTextNode('Also clear '+activated.length+' registered '+(activated.length===1?'device':'devices')+' (check this only if the user replaced/formatted their PC)'));
        confirmBox.append(optLabel);
      }
      article.append(confirmBox);
    }
    const clipsCountLabel=formatClipsCount(license.download_count)+(license.last_download_at?' · last '+date(license.last_download_at,''):'');
    const stats=node('div',undefined,'license-stats');for(const pair of [['Time remaining',remainingLabel],['Devices',activated.length+' / '+license.max_devices],['Clips downloaded',clipsCountLabel],['Duration',durationLabel],['Expires',expiresLabel]]){const x=node('span');x.append(document.createTextNode(pair[0]+' '),node('strong',pair[1]));stats.append(x)}article.append(stats);
    const grid=node('div',undefined,'edit-grid');
    const max=document.createElement('input');max.type='number';max.min='1';max.max='10000';max.value=savedDraft?savedDraft.maxDevices:String(license.max_devices);max.required=true;
    const days=document.createElement('input');days.type='number';days.min='0';days.max='36500';days.value=savedDraft?savedDraft.days:String(license.days);days.required=true;
    const reason=document.createElement('textarea');reason.maxLength=400;reason.value=savedDraft?savedDraft.message:(license.message||'');reason.placeholder='Message shown when disabled';
    const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=savedDraft?savedDraft.enabled:!!license.enabled;
    const syncDraft=()=>{
      const next={maxDevices:max.value,days:days.value,message:reason.value,enabled:enabled.checked};
      const dirty=isDraftDirty(license,next);
      if(dirty)drafts.set(license.id,next);else drafts.delete(license.id);
      article.classList.toggle('dirty',dirty);
      unsavedBadge.hidden=!dirty;
      updateSaveBar();
    };
    max.addEventListener('input',syncDraft);days.addEventListener('input',syncDraft);reason.addEventListener('input',syncDraft);enabled.addEventListener('change',syncDraft);
    grid.append(field('Device limit',max),field('Duration in days · 0 is unlimited',days),field('Message when disabled',reason,'reason'),field('License enabled',enabled,'switch-label'));details.append(grid);
    const recoveryBox=node('div',undefined,'recovery-box'), recoveryCopy=node('div');
    recoveryCopy.append(node('h4','Lost key recovery'),node('p','Generate a replacement CD- key while keeping prior license details intact: '+remainingLabel+', '+activated.length+'/'+license.max_devices+' devices, '+durationLabel+', and synced app preferences.'));
    const manageRegenBtn=button('Regenerate key','secondary',()=>{
      pendingRegenLicenseId=license.id;
      pendingRegenClearDevices=false;
      render();
    });
    recoveryBox.append(recoveryCopy,manageRegenBtn);
    details.append(recoveryBox);
    details.append(node('h4','Registered devices','devices-title'));
    if(!activated.length)details.append(node('p','No devices have activated this key.','license-subtitle'));
    for(const d of activated){const row=node('div',undefined,'device'),data=node('div');data.append(node('strong','Device '+d.device_id),node('p','Last IP: '+(d.last_ip||'Unavailable')+' · Last seen: '+date(d.last_seen,'Unknown')));const remove=button('Remove device','danger',async()=>{if(!confirm('Remove this device? It will need an available slot to activate again.'))return;remove.disabled=true;try{await call('remove-device',{id:license.id,deviceId:d.device_id});await refresh();announce('Device removed.')}catch(e){announce(e.message,true)}finally{remove.disabled=false}});row.append(data,remove);details.append(row)}article.append(details);list.append(article)
  }
  updateSaveBar();
  renderResellers();
}
function renderPointsEditor(){
  if(!currentPointsConfig||!$('pts-7'))return;
  $('pts-7').value=String(currentPointsConfig.tier7Days??3);
  $('pts-30').value=String(currentPointsConfig.tier30Days??10);
  $('pts-90').value=String(currentPointsConfig.tier90Days??25);
  $('pts-180').value=String(currentPointsConfig.tier180Days??45);
  $('pts-365').value=String(currentPointsConfig.tier365Days??80);
  $('pts-lifetime').value=String(currentPointsConfig.lifetimePoints??150);
  $('pts-extra-pct').value=String(currentPointsConfig.extraDevicePercent??50);
  if($('points-updated-note')){
    const p30=Number(currentPointsConfig.tier30Days??10);
    const pct=Number(currentPointsConfig.extraDevicePercent??50);
    const extra30=pct>0?Math.max(1,Math.ceil(p30*pct/100)):0;
    $('points-updated-note').textContent=(currentPointsConfig.updatedAt?'Updated '+dateTime(currentPointsConfig.updatedAt,'just now')+' · ':'')+'30d 1 PC = '+p30+' pts · 30d 2 PCs = '+(p30+extra30)+' pts · Lifetime 1 PC = '+Number(currentPointsConfig.lifetimePoints??150)+' pts';
  }
}
function renderResellers(){
  renderPointsEditor();
  const list=$('resellers-list');
  if(!list)return;
  const activeCount=currentResellers.filter(r=>r.enabled&&(!r.expiresAt||Date.parse(r.expiresAt)>Date.now())).length;
  const remainingSum=currentResellers.reduce((sum,r)=>sum+Math.max(0,Number(r.pointsRemaining??r.creditsRemaining??0)),0);
  const spentSum=currentResellers.reduce((sum,r)=>sum+Number(r.pointsUsed??r.creditsUsed??0),0);
  if($('stat-resellers-total'))$('stat-resellers-total').textContent=String(currentResellers.length);
  if($('stat-resellers-active'))$('stat-resellers-active').textContent=String(activeCount);
  if($('stat-resellers-remaining'))$('stat-resellers-remaining').textContent=remainingSum.toLocaleString()+' pts';
  if($('stat-resellers-issued'))$('stat-resellers-issued').textContent=spentSum.toLocaleString()+' pts';
  list.replaceChildren();
  if(!currentResellers.length){
    const empty=node('div',undefined,'empty');
    empty.append(node('strong','No resellers yet'),node('span','Create a reseller account to issue a separate RS- reseller license with its own points balance.'));
    list.append(empty);
    return;
  }
  for(const rsl of currentResellers){
    const ptsTotal=Number(rsl.pointsTotal??rsl.creditsTotal??0);
    const ptsUsed=Number(rsl.pointsUsed??rsl.creditsUsed??0);
    const ptsRemaining=Math.max(0,Number(rsl.pointsRemaining??rsl.creditsRemaining??(ptsTotal-ptsUsed)));
    const isExpired=rsl.expiresAt&&Date.parse(rsl.expiresAt)<=Date.now();
    const statusText=!rsl.enabled?'Disabled':isExpired?'Expired':'Active';
    const statusCls=!rsl.enabled?'disabled':isExpired?'expired':'enabled';
    const article=node('article',undefined,'license');
    const header=node('div',undefined,'license-header');
    const info=node('div');
    const heading=node('div',undefined,'license-heading');
    heading.append(node('h3',rsl.name),node('span',statusText,'badge '+statusCls));
    info.append(heading,node('p','ID: '+rsl.id+(rsl.contact?' · '+rsl.contact:'')+' · Key v'+rsl.keyVersion,'license-subtitle'));
    const details=node('div',undefined,'license-details');
    const isOpen=expandedResellerIds.has(rsl.id);
    details.hidden=!isOpen;
    const toggleBtn=button(isOpen?'Close':'Manage','secondary',()=>{
      details.hidden=!details.hidden;
      if(details.hidden)expandedResellerIds.delete(rsl.id);else expandedResellerIds.add(rsl.id);
      toggleBtn.textContent=details.hidden?'Manage':'Close';
      toggleBtn.setAttribute('aria-expanded',String(!details.hidden));
    });
    toggleBtn.setAttribute('aria-expanded',String(isOpen));
    header.append(info,toggleBtn);
    article.append(header);
    const rslRemaining=formatResellerRemaining(rsl);
    const policyLabel=(rsl.allowLifetime?'Up to '+rsl.maxDaysPerKey+'d + Lifetime':'Up to '+rsl.maxDaysPerKey+'d')+' · '+rsl.maxDevicesPerKey+' devices max';
    const isJustRegenRsl=lastRegenResellerId===rsl.id;
    const rslKeyRow=node('div',undefined,isJustRegenRsl?'saved-key-row reseller-saved-key just-regenerated':'saved-key-row reseller-saved-key'), rslKeyWrap=node('div'), rslKeyActions=node('div',undefined,'saved-key-actions');
    rslKeyWrap.append(node('span','Reseller key','saved-key-label'));
    if(rsl.licenseKey){
      rslKeyWrap.append(node('code',rsl.licenseKey,'saved-key-code'));
      if(isJustRegenRsl)rslKeyWrap.append(node('span','Regenerated · '+rslRemaining,'regen-badge'));
      rslKeyActions.append(button('Copy RS- key','secondary',()=>copyText(rsl.licenseKey,'Reseller key')));
      rslKeyActions.append(button('Copy message','secondary',()=>copyText(buildResellerKeyMessage({key:rsl.licenseKey,name:rsl.name,days:rsl.days,expiresAt:rsl.expiresAt,pointsRemaining:ptsRemaining,isRegenerated:isJustRegenRsl}),'Partner message')));
    }else{
      rslKeyWrap.append(node('span','Old hash cannot be recovered — regenerate to issue a saved RS- key','saved-key-empty'));
    }
    rslKeyActions.append(button('Regenerate RS- key','secondary',()=>{
      pendingRegenResellerId=pendingRegenResellerId===rsl.id?null:rsl.id;
      renderResellers();
    }));
    rslKeyRow.append(rslKeyWrap,rslKeyActions);
    article.append(rslKeyRow);
    if(pendingRegenResellerId===rsl.id){
      const confirmBox=node('div',undefined,'regen-confirm');
      const topRow=node('div',undefined,'regen-confirm-top');
      const msg=node('span');
      msg.append(document.createTextNode('Regenerate lost/old RS- key for '),node('strong',rsl.name),document.createTextNode('? Keeps all prior reseller settings intact and logs out previous portal sessions immediately.'));
      const confirmActions=node('div',undefined,'regen-confirm-actions');
      const doRotate=button('Confirm regenerate','danger',async()=>{
        doRotate.disabled=true;
        try{
          const res=await call('resellers-rotate-key',{id:rsl.id});
          pendingRegenResellerId=null;
          lastRegenResellerId=rsl.id;
          newResellerKey=res.key;
          const preservedRslRem=formatResellerRemaining({expiresAt:res.expiresAt});
          newResellerMessage=buildResellerKeyMessage({key:res.key,name:res.name||rsl.name,days:res.days,expiresAt:res.expiresAt,pointsRemaining:res.pointsRemaining??ptsRemaining,isRegenerated:true});
          if($('new-reseller-key-title'))$('new-reseller-key-title').textContent='Regenerated reseller key · '+rsl.name;
          if($('new-reseller-key-desc'))$('new-reseller-key-desc').textContent='Old RS- key invalidated · Preserved '+preservedRslRem+' · Points balance unchanged ('+(res.pointsRemaining??ptsRemaining)+' pts) · Key policy unchanged.';
          $('new-reseller-key').textContent=newResellerKey;
          $('new-reseller-key-panel').hidden=false;
          await refresh();
          announce('New RS- key generated for '+rsl.name+' · Preserved '+preservedRslRem+'.');
        }catch(e){announce(e.message,true);doRotate.disabled=false}
      });
      const cancelRotate=button('Cancel','secondary',()=>{pendingRegenResellerId=null;renderResellers()});
      confirmActions.append(doRotate,cancelRotate);
      topRow.append(msg,confirmActions);
      const detailsBar=node('div',undefined,'regen-details');
      for(const pair of [['Time remaining',rslRemaining],['Expires',date(rsl.expiresAt,'Never')],['Points left',ptsRemaining+' pts ('+ptsUsed+'/'+ptsTotal+' spent)'],['Policy',policyLabel],['Status',statusText]]){
        const item=node('span');item.append(document.createTextNode(pair[0]+': '),node('strong',pair[1]));detailsBar.append(item);
      }
      confirmBox.append(topRow,detailsBar);
      article.append(confirmBox);
    }
    const rslClips=currentLicenses.filter(x=>x.reseller_id===rsl.id).reduce((sum,x)=>sum+Math.max(0,Number(x.download_count||0)),0);
    const stats=node('div',undefined,'license-stats');
    for(const pair of [['Time remaining',rslRemaining],['Points',ptsRemaining+' pts left ('+ptsUsed+' / '+ptsTotal+' spent)'],['Clips downloaded',formatClipsCount(rslClips)],['Key policy',policyLabel],['Expires',date(rsl.expiresAt,'Never')]]){
      const x=node('span');x.append(document.createTextNode(pair[0]+' '),node('strong',pair[1]));stats.append(x);
    }
    article.append(stats);
    const grid=node('div',undefined,'site-grid');
    const nameIn=document.createElement('input');nameIn.maxLength=80;nameIn.value=rsl.name;
    const contactIn=document.createElement('input');contactIn.maxLength=120;contactIn.value=rsl.contact||'';
    const pointsIn=document.createElement('input');pointsIn.type='number';pointsIn.min=String(ptsUsed);pointsIn.max='1000000';pointsIn.value=String(ptsTotal);
    const maxDaysIn=document.createElement('input');maxDaysIn.type='number';maxDaysIn.min='1';maxDaysIn.max='36500';maxDaysIn.value=String(rsl.maxDaysPerKey);
    const maxDevIn=document.createElement('input');maxDevIn.type='number';maxDevIn.min='1';maxDevIn.max='1000';maxDevIn.value=String(rsl.maxDevicesPerKey);
    const daysIn=document.createElement('input');daysIn.type='number';daysIn.min='0';daysIn.max='36500';daysIn.value=String(rsl.days);
    const msgIn=document.createElement('input');msgIn.maxLength=400;msgIn.placeholder='Optional message shown when disabled';msgIn.value=rsl.message||'';
    const lifeIn=document.createElement('input');lifeIn.type='checkbox';lifeIn.checked=!!rsl.allowLifetime;
    const enabledIn=document.createElement('input');enabledIn.type='checkbox';enabledIn.checked=!!rsl.enabled;
    grid.append(
      field('Reseller name',nameIn),
      field('Contact',contactIn),
      field('Total points (min '+ptsUsed+' spent)',pointsIn),
      field('Max days / customer key',maxDaysIn),
      field('Max devices / customer key',maxDevIn),
      field('Reseller access days (0 = never)',daysIn),
      field('Disabled message',msgIn,'span-3'),
      field('Allow lifetime customer keys',lifeIn,'switch-label'),
      field('Reseller license enabled',enabledIn,'switch-label')
    );
    const actions=node('div',undefined,'details-actions');
    const saveBtn=button('Save reseller','primary',async()=>{
      saveBtn.disabled=true;
      try{
        await call('resellers-edit',{id:rsl.id,name:nameIn.value,contact:contactIn.value,pointsTotal:Number(pointsIn.value),maxDaysPerKey:Number(maxDaysIn.value),allowLifetime:lifeIn.checked,maxDevicesPerKey:Number(maxDevIn.value),days:Number(daysIn.value),enabled:enabledIn.checked,message:msgIn.value});
        await refresh();
        announce('Reseller settings saved.');
      }catch(e){announce(e.message,true)}finally{saveBtn.disabled=false}
    });
    const rotateBtn=button('Regenerate RS- key','danger',()=>{
      pendingRegenResellerId=rsl.id;
      renderResellers();
    });
    actions.append(saveBtn,rotateBtn);
    details.append(grid,actions);
    article.append(details);
    list.append(article);
  }
}
function renderSiteEditor(){
  if(!currentSite||!$('plan-editor-list'))return;
  const sel=$('site-currency');
  if(sel&&sel.options.length!==supportedCurrencies.length){
    sel.replaceChildren();
    for(const code of supportedCurrencies){const opt=document.createElement('option');opt.value=code;opt.textContent=code;sel.append(opt)}
  }
  $('site-brand').value=currentSite.brandName||'';
  $('site-version').value=currentSite.releaseVersion||'';
  $('site-currency').value=currentSite.baseCurrency||'USD';
  $('site-hero-title').value=currentSite.heroTitle||'';
  $('site-download-label').value=currentSite.downloadLabel||'';
  $('site-hero-subtitle').value=currentSite.heroSubtitle||'';
  $('site-download-url').value=currentSite.downloadUrl||'';
  $('site-purchase-url').value=currentSite.purchaseUrl||'';
  $('site-support-note').value=currentSite.supportNote||'';
  if($('site-updated-note'))$('site-updated-note').textContent=currentSite.updatedAt?'Last synced '+dateTime(currentSite.updatedAt,'just now')+' · Public endpoint /api/public/site':'Using default website settings · Click Save & sync to publish';
  setSiteDirty(false);
  renderPlanCards();
  renderReferralEditor();
}
function renderReferralEditor(){
  if(!currentReferral||!$('ref-starter'))return;
  $('ref-starter').value=String(currentReferral.starterClips??2);
  $('ref-referrer-reward').value=String(currentReferral.referrerRewardClips??5);
  $('ref-referee-reward').value=String(currentReferral.refereeRewardClips??3);
  $('ref-max-referrals').value=String(currentReferral.maxReferralsPerAccount??50);
  $('ref-enabled').checked=!!currentReferral.enabled;
  if($('ref-stats-summary')&&currentReferralSummary){
    $('ref-stats-summary').textContent=currentReferralSummary.totalAccounts+' devices · '+currentReferralSummary.totalClaims+' referrals · '+currentReferralSummary.totalUsed+' free clips used';
  }
  setReferralDirty(false);
}
function renderPlanCards(){
  const wrap=$('plan-editor-list');
  if(!wrap||!currentSite)return;
  wrap.replaceChildren();
  const plans=currentSite.plans||[];
  plans.forEach((plan,index)=>{
    const card=node('article',undefined,'plan-editor-card');
    const head=node('div',undefined,'plan-editor-head');
    head.append(node('h3','Plan '+(index+1)+' · '+(plan.name||'Untitled')));
    if(plans.length>1){
      head.append(button('Remove plan','danger',()=>{currentSite.plans.splice(index,1);setSiteDirty(true);renderPlanCards()}));
    }
    const grid=node('div',undefined,'plan-editor-grid');
    const nameIn=document.createElement('input');nameIn.maxLength=60;nameIn.value=plan.name||'';nameIn.addEventListener('input',()=>{plan.name=nameIn.value;head.firstChild.textContent='Plan '+(index+1)+' · '+(plan.name||'Untitled');setSiteDirty(true)});
    const tagIn=document.createElement('input');tagIn.maxLength=140;tagIn.value=plan.tagline||'';tagIn.addEventListener('input',()=>{plan.tagline=tagIn.value;setSiteDirty(true)});
    const priceIn=document.createElement('input');priceIn.type='number';priceIn.min='0';priceIn.max='100000';priceIn.step='0.01';priceIn.value=String(plan.price??0);priceIn.addEventListener('input',()=>{plan.price=Number(priceIn.value);setSiteDirty(true)});
    const daysIn=document.createElement('input');daysIn.type='number';daysIn.min='0';daysIn.max='36500';daysIn.step='1';daysIn.value=String(plan.days??30);daysIn.addEventListener('input',()=>{plan.days=Number(daysIn.value);setSiteDirty(true)});
    const devIn=document.createElement('input');devIn.type='number';devIn.min='1';devIn.max='10000';devIn.step='1';devIn.value=String(plan.maxDevices??1);devIn.addEventListener('input',()=>{plan.maxDevices=Number(devIn.value);setSiteDirty(true)});
    const popIn=document.createElement('input');popIn.type='checkbox';popIn.checked=!!plan.popular;popIn.addEventListener('change',()=>{plan.popular=popIn.checked;setSiteDirty(true)});
    const ctaIn=document.createElement('input');ctaIn.maxLength=50;ctaIn.value=plan.ctaLabel||'';ctaIn.addEventListener('input',()=>{plan.ctaLabel=ctaIn.value;setSiteDirty(true)});
    const urlIn=document.createElement('input');urlIn.maxLength=400;urlIn.placeholder='Optional checkout URL (overrides default)';urlIn.value=plan.ctaUrl||'';urlIn.addEventListener('input',()=>{plan.ctaUrl=urlIn.value;setSiteDirty(true)});
    const featIn=document.createElement('textarea');featIn.rows=3;featIn.placeholder='One feature per line';featIn.value=(plan.features||[]).join('\n');featIn.addEventListener('input',()=>{plan.features=featIn.value.split('\n').map(s=>s.trim()).filter(Boolean);setSiteDirty(true)});
    grid.append(
      field('Plan name',nameIn,'span-2'),
      field('Short tagline',tagIn,'span-2'),
      field('Price ('+(currentSite.baseCurrency||'USD')+')',priceIn),
      field('Duration days (0 = Lifetime)',daysIn),
      field('Device limit',devIn),
      field('Highlight as most popular',popIn,'switch-label'),
      field('Button text',ctaIn,'span-2'),
      field('Checkout / buy link',urlIn,'span-2'),
      field('Included features (one per line)',featIn,'span-4')
    );
    card.append(head,grid);
    wrap.append(card);
  });
}
function readSiteFieldsIntoState(){
  if(!currentSite)return null;
  return {
    brandName:$('site-brand').value.trim(),
    tagline:currentSite.tagline||'Fast, private video downloads for Windows.',
    releaseVersion:$('site-version').value.trim(),
    baseCurrency:$('site-currency').value,
    heroTitle:$('site-hero-title').value.trim(),
    downloadLabel:$('site-download-label').value.trim(),
    heroSubtitle:$('site-hero-subtitle').value.trim(),
    downloadUrl:$('site-download-url').value.trim(),
    purchaseUrl:$('site-purchase-url').value.trim(),
    supportNote:$('site-support-note').value.trim(),
    plans:(currentSite.plans||[]).map((p,i)=>({
      id:p.id||('plan-'+(i+1)),
      name:String(p.name||'').trim(),
      tagline:String(p.tagline||'').trim(),
      price:Number(p.price),
      days:Number(p.days),
      maxDevices:Number(p.maxDevices),
      popular:!!p.popular,
      ctaLabel:String(p.ctaLabel||'Get License').trim(),
      ctaUrl:String(p.ctaUrl||'').trim(),
      features:Array.isArray(p.features)?p.features.map(f=>String(f).trim()).filter(Boolean):[],
    })),
  };
}
let liveSyncInFlight=false, lastLiveSyncAt=0;
async function refreshLicensesOnly(){
  const result=await call('list');
  if(!Array.isArray(result.licenses)||!Array.isArray(result.devices))throw Error('The server returned an unexpected response.');
  currentLicenses=result.licenses;currentDevices=result.devices;currentResets=Array.isArray(result.resetRequests)?result.resetRequests:[];currentResellers=Array.isArray(result.resellers)?result.resellers:[];if(result.pointsConfig)currentPointsConfig=result.pointsConfig;
  lastLiveSyncAt=Date.now();
  render();
}
function canSilentLiveSync(){
  if($('manage').hidden||document.hidden||liveSyncInFlight)return false;
  if(drafts.size>0||savingAll||savingPoints||pendingRegenLicenseId||pendingRegenResellerId)return false;
  if($('create-panel')&&!$('create-panel').hidden)return false;
  if($('create-reseller-panel')&&!$('create-reseller-panel').hidden)return false;
  if(expandedIds.size>0||expandedResellerIds.size>0)return false;
  const active=document.activeElement;
  if(active&&(active.tagName==='INPUT'||active.tagName==='TEXTAREA'||active.tagName==='SELECT')&&active.id!=='search')return false;
  return true;
}
async function silentLiveSync(force){
  if(!canSilentLiveSync())return;
  if(!force&&Date.now()-lastLiveSyncAt<5000)return;
  liveSyncInFlight=true;
  try{await refreshLicensesOnly()}catch{}finally{liveSyncInFlight=false}
}
async function refresh(){
  const result=await call('list');
  if(!Array.isArray(result.licenses)||!Array.isArray(result.devices))throw Error('The server returned an unexpected response.');
  currentLicenses=result.licenses;currentDevices=result.devices;currentResets=Array.isArray(result.resetRequests)?result.resetRequests:[];currentResellers=Array.isArray(result.resellers)?result.resellers:[];if(result.pointsConfig)currentPointsConfig=result.pointsConfig;
  lastLiveSyncAt=Date.now();
  const siteRes=await call('site-get');
  if(siteRes&&siteRes.config){
    currentSite=siteRes.config;
    if(siteRes.referralConfig)currentReferral=siteRes.referralConfig;
    if(siteRes.referralSummary)currentReferralSummary=siteRes.referralSummary;
    if(Array.isArray(siteRes.currencies)&&siteRes.currencies.length)supportedCurrencies=siteRes.currencies;
    renderSiteEditor();
  }
  render();
}
$('save-all').addEventListener('click',async()=>{
  if(!drafts.size||savingAll)return;
  const edits=[];let disablingCount=0;
  for(const [id,draft] of drafts.entries()){
    const license=currentLicenses.find(x=>x.id===id);
    if(!license)continue;
    const maxNum=Number(draft.maxDevices), daysNum=Number(draft.days);
    const label=license.label||license.id;
    if(draft.maxDevices===''||!Number.isInteger(maxNum)||maxNum<1||maxNum>10000){announce('Enter a device limit between 1 and 10000 for '+label+'.',true);return}
    if(draft.days===''||!Number.isInteger(daysNum)||daysNum<0||daysNum>36500){announce('Enter duration days between 0 and 36500 for '+label+'.',true);return}
    if(license.enabled&&!draft.enabled)disablingCount++;
    edits.push({id,enabled:draft.enabled,message:draft.message,maxDevices:maxNum,days:daysNum});
  }
  if(!edits.length){clearDrafts();return}
  if(disablingCount>0&&!confirm(disablingCount===1?'Disable 1 license? Its disabled message will appear when its users next open the app.':'Disable '+disablingCount+' licenses? Their disabled messages will appear when their users next open the app.'))return;
  savingAll=true;updateSaveBar();
  try{
    await call('edit-batch',{edits});
    drafts.clear();
    await refresh();
    announce(edits.length===1?'Saved 1 license change.':'Saved '+edits.length+' license changes.');
  }catch(e){
    announce(e.message,true);
  }finally{
    savingAll=false;updateSaveBar();
  }
});
$('discard-all').addEventListener('click',()=>{if(!drafts.size)return;drafts.clear();render();announce('Unsaved changes discarded.')});
$('login').addEventListener('submit',async event=>{event.preventDefault();const submit=$('sign-in'),password=$('token').value;submit.disabled=true;submit.textContent='Signing in…';try{await call('login',{password,remember:$('remember').checked});$('token').value='';await refresh();showDashboard();announce('Signed in.')}catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Sign in'}});
$('toggle-password').addEventListener('click',()=>{const show=$('token').type==='password';$('token').type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show';$('toggle-password').setAttribute('aria-label',show?'Hide password':'Show password');$('toggle-password').setAttribute('aria-pressed',String(show))});
$('logout').addEventListener('click',async()=>{if((drafts.size||siteDirty||referralDirty)&&!confirm('You have unsaved changes. Sign out and discard them?'))return;try{await call('logout')}catch(e){announce(e.message,true);return}newKey='';newResellerKey='';$('newkey').textContent='';$('newkey-panel').hidden=true;if($('new-reseller-key'))$('new-reseller-key').textContent='';if($('new-reseller-key-panel'))$('new-reseller-key-panel').hidden=true;showLogin();announce('Signed out.')});
$('new-license').addEventListener('click',()=>{$('create-panel').hidden=false;$('label').focus()});$('cancel-create').addEventListener('click',()=>{$('create-panel').hidden=true});
$('create').addEventListener('submit',async event=>{event.preventDefault();const submit=$('create-submit');submit.disabled=true;submit.textContent='Generating…';try{const maxDevices=Number($('max').value), days=Number($('days').value), label=$('label').value;const result=await call('create',{label,maxDevices,days});newKey=result.key;lastRegenLicenseId=null;newKeyMessage=buildCustomerKeyMessage({key:result.key,label,days,maxDevices,activatedAt:null,expiresAt:null,isRegenerated:false});if($('newkey-title'))$('newkey-title').textContent='Your new license key';if($('newkey-desc'))$('newkey-desc').textContent='Copy this key now or anytime later from the user’s license card below.';$('newkey').textContent=newKey;$('newkey-panel').hidden=false;$('create-panel').hidden=true;$('label').value='';try{await refresh()}catch(e){announce('Key created, but the license list could not refresh. Copy your key now.',true);return}announce('Key created and saved on the license card below.')}catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Generate key'}});
$('copy-key').addEventListener('click',()=>{if(newKey)copyText(newKey,'License key')});
if($('copy-key-msg'))$('copy-key-msg').addEventListener('click',()=>{if(newKeyMessage||newKey)copyText(newKeyMessage||newKey,'Customer message')});
$('dismiss-key').addEventListener('click',()=>{newKey='';newKeyMessage='';$('newkey').textContent='';$('newkey-panel').hidden=true});$('search').addEventListener('input',render);$('refresh').addEventListener('click',async()=>{if(drafts.size&&!confirm('Refreshing will discard your unsaved changes. Continue?'))return;const b=$('refresh');b.disabled=true;try{drafts.clear();await refresh();announce('Licenses refreshed.')}catch(e){announce(e.message,true)}finally{b.disabled=false}});
if($('new-reseller'))$('new-reseller').addEventListener('click',()=>{$('create-reseller-panel').hidden=false;$('rsl-name').focus()});
if($('cancel-create-reseller'))$('cancel-create-reseller').addEventListener('click',()=>{$('create-reseller-panel').hidden=true});
if($('create-reseller-form'))$('create-reseller-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const submit=$('create-reseller-submit');submit.disabled=true;submit.textContent='Generating…';
  try{
    const result=await call('resellers-create',{name:$('rsl-name').value,contact:$('rsl-contact').value,pointsTotal:Number($('rsl-credits').value),maxDaysPerKey:Number($('rsl-max-days').value),allowLifetime:$('rsl-allow-lifetime').checked,maxDevicesPerKey:Number($('rsl-max-devices').value),days:Number($('rsl-days').value)});
    newResellerKey=result.key;
    lastRegenResellerId=null;
    newResellerMessage=buildResellerKeyMessage({key:result.key,name:result.reseller?.name||$('rsl-name').value,days:result.reseller?.days||0,expiresAt:result.reseller?.expiresAt||null,pointsRemaining:result.reseller?.pointsRemaining??Number($('rsl-credits').value),isRegenerated:false});
    if($('new-reseller-key-title'))$('new-reseller-key-title').textContent='New reseller access license (RS-)';
    if($('new-reseller-key-desc'))$('new-reseller-key-desc').textContent='Send this separate reseller key to your partner for the Reseller Portal. It also remains saved on their reseller card below.';
    $('new-reseller-key').textContent=newResellerKey;
    $('new-reseller-key-panel').hidden=false;
    $('create-reseller-panel').hidden=true;
    $('rsl-name').value='';$('rsl-contact').value='';
    await refresh();
    announce('Reseller license created and saved on the reseller card below.');
  }catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Generate reseller key'}
});
if($('save-reseller-points'))$('save-reseller-points').addEventListener('click',async()=>{
  if(savingPoints)return;
  const btn=$('save-reseller-points');
  savingPoints=true;btn.disabled=true;btn.textContent='Saving…';
  try{
    const res=await call('reseller-points-save',{config:{
      tier7Days:Number($('pts-7').value),
      tier30Days:Number($('pts-30').value),
      tier90Days:Number($('pts-90').value),
      tier180Days:Number($('pts-180').value),
      tier365Days:Number($('pts-365').value),
      lifetimePoints:Number($('pts-lifetime').value),
      extraDevicePercent:Number($('pts-extra-pct').value),
    }});
    currentPointsConfig=res.pointsConfig;
    renderPointsEditor();
    announce('Reseller points pricing saved.');
  }catch(e){announce(e.message,true)}finally{savingPoints=false;btn.disabled=false;btn.textContent='Save points pricing'}
});
if($('copy-reseller-key'))$('copy-reseller-key').addEventListener('click',()=>{if(newResellerKey)copyText(newResellerKey,'Reseller key')});
if($('copy-reseller-msg'))$('copy-reseller-msg').addEventListener('click',()=>{if(newResellerMessage||newResellerKey)copyText(newResellerMessage||newResellerKey,'Partner message')});
if($('dismiss-reseller-key'))$('dismiss-reseller-key').addEventListener('click',()=>{newResellerKey='';newResellerMessage='';$('new-reseller-key').textContent='';$('new-reseller-key-panel').hidden=true});
if($('refresh-resellers'))$('refresh-resellers').addEventListener('click',async()=>{const b=$('refresh-resellers');b.disabled=true;try{await refresh();announce('Resellers refreshed.')}catch(e){announce(e.message,true)}finally{b.disabled=false}});
if($('tab-licenses'))$('tab-licenses').addEventListener('click',()=>setAdminTab('licenses'));
if($('tab-resellers'))$('tab-resellers').addEventListener('click',()=>setAdminTab('resellers'));
if($('tab-website'))$('tab-website').addEventListener('click',()=>setAdminTab('website'));
for(const id of ['site-brand','site-version','site-hero-title','site-download-label','site-hero-subtitle','site-download-url','site-purchase-url','site-support-note']){
  if($(id))$(id).addEventListener('input',()=>setSiteDirty(true));
}
if($('site-currency'))$('site-currency').addEventListener('change',()=>{if(currentSite){currentSite.baseCurrency=$('site-currency').value;setSiteDirty(true);renderPlanCards()}});
for(const id of ['ref-starter','ref-referrer-reward','ref-referee-reward','ref-max-referrals']){
  if($(id))$(id).addEventListener('input',()=>setReferralDirty(true));
}
if($('ref-enabled'))$('ref-enabled').addEventListener('change',()=>setReferralDirty(true));
if($('add-plan'))$('add-plan').addEventListener('click',()=>{
  if(!currentSite)return;
  if((currentSite.plans||[]).length>=6){announce('You can publish up to 6 pricing plans.',true);return}
  currentSite.plans.push({id:'plan-'+(currentSite.plans.length+1),name:'New Plan',tagline:'Custom license tier.',price:15,days:90,maxDevices:2,popular:false,ctaLabel:'Get License',ctaUrl:'',features:['All supported platforms','Automatic updates']});
  setSiteDirty(true);
  renderPlanCards();
});
if($('save-site'))$('save-site').addEventListener('click',async()=>{
  if(savingSite||!currentSite)return;
  const payload=readSiteFieldsIntoState();
  if(!payload)return;
  const btn=$('save-site');
  savingSite=true;btn.disabled=true;btn.textContent='Syncing…';
  try{
    const res=await call('site-save',{config:payload});
    currentSite=res.config;
    renderSiteEditor();
    announce('Website & pricing synced live.');
  }catch(e){
    announce(e.message,true);
  }finally{
    savingSite=false;btn.disabled=false;btn.textContent='Save & sync to website';
  }
});
if($('save-referrals'))$('save-referrals').addEventListener('click',async()=>{
  if(savingReferrals)return;
  const payload={
    enabled:$('ref-enabled').checked,
    starterClips:Number($('ref-starter').value),
    referrerRewardClips:Number($('ref-referrer-reward').value),
    refereeRewardClips:Number($('ref-referee-reward').value),
    maxReferralsPerAccount:Number($('ref-max-referrals').value),
  };
  const btn=$('save-referrals');
  savingReferrals=true;btn.disabled=true;btn.textContent='Saving…';
  try{
    const res=await call('referrals-save',{config:payload});
    currentReferral=res.referralConfig;
    renderReferralEditor();
    announce('Referral clip rewards saved.');
  }catch(e){
    announce(e.message,true);
  }finally{
    savingReferrals=false;btn.disabled=false;btn.textContent='Save referral rewards';
  }
});
window.addEventListener('beforeunload',event=>{if(newKey||drafts.size||siteDirty||referralDirty){event.preventDefault();event.returnValue=''}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void silentLiveSync(false)});
window.addEventListener('focus',()=>{void silentLiveSync(false)});
setInterval(()=>{void silentLiveSync(false)},20000);
(async()=>{try{await refresh();showDashboard()}catch(e){showLogin();if(!/session has ended/i.test(e.message))announce(e.message,true)}})();
