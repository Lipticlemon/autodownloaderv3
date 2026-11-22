'use strict';
const $ = id => document.getElementById(id);
let currentLicenses=[], currentDevices=[], currentResets=[], newKey='', flashTimer, savingAll=false;
const drafts = new Map(), expandedIds = new Set();
function node(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x}
function announce(message,isError){const box=$('feedback');clearTimeout(flashTimer);box.textContent=message;box.classList.toggle('error',!!isError);box.hidden=false;flashTimer=setTimeout(()=>box.hidden=true,7000)}
function clearDrafts(){drafts.clear();updateSaveBar()}
function showLogin(){ $('loading').hidden=true;$('manage').hidden=true;$('logout').hidden=true;$('signin-view').hidden=false;$('licenses').replaceChildren();if($('reset-list'))$('reset-list').replaceChildren();currentLicenses=[];currentDevices=[];currentResets=[];expandedIds.clear();clearDrafts() }
function showDashboard(){ $('loading').hidden=true;$('signin-view').hidden=true;$('manage').hidden=false;$('logout').hidden=false;updateSaveBar() }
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
  $('stat-total').textContent=String(currentLicenses.length);$('stat-enabled').textContent=String(currentLicenses.filter(x=>!!x.enabled).length);$('stat-disabled').textContent=String(currentLicenses.filter(x=>!x.enabled).length);$('stat-devices').textContent=String(currentDevices.length);
  const validIds=new Set(currentLicenses.map(x=>x.id));for(const id of [...drafts.keys()]){if(!validIds.has(id))drafts.delete(id)}
  const query=$('search').value.trim().toLowerCase();const list=$('licenses');list.replaceChildren();const matches=currentLicenses.filter(x=>(x.label+' '+x.id).toLowerCase().includes(query));
  if(!matches.length){const empty=node('div',undefined,'empty');empty.append(node('strong',query?'No matching licenses':'No licenses yet'),node('span',query?'Try a different label or ID.':'Create your first license to give someone access.'));list.append(empty);updateSaveBar();return}
  for(const license of matches){
    const activated=currentDevices.filter(x=>x.license_id===license.id), status=getStatus(license), savedDraft=drafts.get(license.id), isDirty=!!savedDraft;
    const article=node('article',undefined,isDirty?'license dirty':'license'), header=node('div',undefined,'license-header'), info=node('div'), heading=node('div',undefined,'license-heading');
    const unsavedBadge=node('span','Unsaved','badge unsaved');unsavedBadge.hidden=!isDirty;
    heading.append(node('h3',license.label||'Untitled license'),node('span',status[0],'badge '+status[1]),unsavedBadge);info.append(heading,node('p','ID: '+license.id,'license-subtitle'));
    const details=node('div',undefined,'license-details');const isOpen=expandedIds.has(license.id);details.hidden=!isOpen;
    const editButton=button(isOpen?'Close':'Manage','secondary',()=>{details.hidden=!details.hidden;if(details.hidden)expandedIds.delete(license.id);else expandedIds.add(license.id);editButton.textContent=details.hidden?'Manage':'Close';editButton.setAttribute('aria-expanded',String(!details.hidden))});editButton.setAttribute('aria-expanded',String(isOpen));header.append(info,editButton);article.append(header);
    const stats=node('div',undefined,'license-stats');for(const pair of [['Devices',activated.length+' / '+license.max_devices],['Duration',license.days?license.days+' days':'Unlimited'],['Expires',date(license.expires_at,license.days?'On first activation':'Never')]]){const x=node('span');x.append(document.createTextNode(pair[0]+' '),node('strong',pair[1]));stats.append(x)}article.append(stats);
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
    details.append(node('h4','Registered devices','devices-title'));
    if(!activated.length)details.append(node('p','No devices have activated this key.','license-subtitle'));
    for(const d of activated){const row=node('div',undefined,'device'),data=node('div');data.append(node('strong','Device '+d.device_id),node('p','Last IP: '+(d.last_ip||'Unavailable')+' · Last seen: '+date(d.last_seen,'Unknown')));const remove=button('Remove device','danger',async()=>{if(!confirm('Remove this device? It will need an available slot to activate again.'))return;remove.disabled=true;try{await call('remove-device',{id:license.id,deviceId:d.device_id});await refresh();announce('Device removed.')}catch(e){announce(e.message,true)}finally{remove.disabled=false}});row.append(data,remove);details.append(row)}article.append(details);list.append(article)
  }
  updateSaveBar();
}
async function refresh(){const result=await call('list');if(!Array.isArray(result.licenses)||!Array.isArray(result.devices))throw Error('The server returned an unexpected response.');currentLicenses=result.licenses;currentDevices=result.devices;currentResets=Array.isArray(result.resetRequests)?result.resetRequests:[];render()}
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
$('logout').addEventListener('click',async()=>{if(newKey&&!confirm('You have a new key visible. Have you copied and saved it?'))return;if(drafts.size&&!confirm('You have unsaved license changes. Sign out and discard them?'))return;try{await call('logout')}catch(e){announce(e.message,true);return}newKey='';$('newkey').textContent='';$('newkey-panel').hidden=true;showLogin();announce('Signed out.')});
$('new-license').addEventListener('click',()=>{$('create-panel').hidden=false;$('label').focus()});$('cancel-create').addEventListener('click',()=>{$('create-panel').hidden=true});
$('create').addEventListener('submit',async event=>{event.preventDefault();if(newKey&&!confirm('Your previous key is still displayed. Have you copied and saved it?'))return;const submit=$('create-submit');submit.disabled=true;submit.textContent='Generating…';try{const result=await call('create',{label:$('label').value,maxDevices:Number($('max').value),days:Number($('days').value)});newKey=result.key;$('newkey').textContent=newKey;$('newkey-panel').hidden=false;$('create-panel').hidden=true;$('label').value='';try{await refresh()}catch(e){announce('Key created, but the license list could not refresh. Copy your key now.',true);return}announce('Key created. Copy it before dismissing.')}catch(e){announce(e.message,true)}finally{submit.disabled=false;submit.textContent='Generate key'}});
$('copy-key').addEventListener('click',async()=>{if(!newKey)return;try{await navigator.clipboard.writeText(newKey);announce('License key copied.')}catch(e){const selection=window.getSelection(),range=document.createRange();range.selectNodeContents($('newkey'));selection.removeAllRanges();selection.addRange(range);announce('Select the key and copy it manually.',true)}});
$('dismiss-key').addEventListener('click',()=>{if(!confirm('Have you copied and saved this key? It cannot be displayed again.'))return;newKey='';$('newkey').textContent='';$('newkey-panel').hidden=true});$('search').addEventListener('input',render);$('refresh').addEventListener('click',async()=>{if(drafts.size&&!confirm('Refreshing will discard your unsaved changes. Continue?'))return;const b=$('refresh');b.disabled=true;try{drafts.clear();await refresh();announce('Licenses refreshed.')}catch(e){announce(e.message,true)}finally{b.disabled=false}});
window.addEventListener('beforeunload',event=>{if(newKey||drafts.size){event.preventDefault();event.returnValue=''}});
(async()=>{try{await refresh();showDashboard()}catch(e){showLogin();if(!/session has ended/i.test(e.message))announce(e.message,true)}})();
