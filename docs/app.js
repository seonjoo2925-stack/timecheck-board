'use strict';
const $ = id => document.getElementById(id);
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
const fragment=location.hash.slice(1);
const teamLink=/^team=([a-f0-9]{32})$/.exec(fragment);
let key=teamLink?'':fragment;
const teamPref='tc-team:'+Store.scope;
let team=teamLink?.[1] || stored(localStorage,teamPref,'');
let listing=false;
const workerPref='tc-worker:'+Store.scope;
const draftKey = ()=>'tc-draft:'+Store.scope+':'+key;
let state, selected='', adds=[], removes=[], flight=null, busy=false, syncing=null, timer;
let upload, selection=0, createKey=uid();
function stored(storage,k,fallback) {
  try { return JSON.parse(storage.getItem(k)) ?? fallback; } catch { return fallback; }
}
function notify(text,error=false) {
  const box=$('message');box.textContent=text;box.hidden=false;box.classList.toggle('error',error);
  clearTimeout(timer);timer=setTimeout(()=>box.hidden=true,error?12000:4000);
}
function err(e){const text=e.message || String(e);if($('registerPopup').open)$('registerError').textContent=text;else notify(text,true);}
async function go(next) {
  if(syncing)await syncing.catch(()=>{});
  for(const popup of document.querySelectorAll('dialog[open]'))popup.close();
  history.pushState(null,'','#'+next);
  key=next;state=null;selected='';adds=[];removes=[];flight=null;
  $('canvas').hidden=true;$('emptyStage').hidden=false;
  $('workPart').textContent='타임체크';$('details').textContent=$('dirty').textContent='';
  await openBoard();
}
window.addEventListener('hashchange',()=>location.reload());
async function listLocalBoards(){
  const entries=[];
  for(const localKey of await Store.localBoards()){
    const doc=await Store.readLocal(localKey);
    entries.push({key:localKey,meta:doc.events.reduce(TC.apply,TC.initial(doc.meta)).meta});
  }
  $('localDirectory').hidden=false;
  $('savedBoards').replaceChildren();renderRows($('savedBoards'),entries);
  filterRows();
}
function filterRows(){
  const term=$('query').value.trim().toUpperCase();
  const rows=[...$('lookupPopup').querySelectorAll('[data-part]')];
  for(const row of rows){
    const part=row.dataset.part.toUpperCase();
    row.hidden=!!term && part!==term && !part.slice(3).includes(term);
  }
  $('noMatches').hidden=!term || rows.some(row=>!row.hidden);
}
$('query').oninput=filterRows;
function renderRows(host,entries) {
  for (const item of entries) {
    const b=document.createElement('button'), title=document.createElement('strong'), info=document.createElement('span');
    title.textContent=item.meta.part;info.textContent=item.meta.date+' · '+item.meta.line+' · '+item.meta.qty.toLocaleString('ko-KR')+'개';
    b.className='history-row';b.dataset.part=item.meta.part;b.append(title,info);b.onclick=()=>{if(item.key===key)$('lookupPopup').close();else go(item.key);};host.append(b);
  }
}
function rememberTeam(value) {
  team=value;
  try { localStorage.setItem(teamPref,JSON.stringify(value)); } catch {}
}
async function loadDirectory(credentials) {
  if(listing)return;
  listing=true;$('reloadTeam').disabled=true;
  try {
    const res=await Store.request({action:'directory',...credentials});
    rememberTeam(res.team);
    $('connectTeam').hidden=true;$('copyTeam').hidden=false;$('reloadTeam').hidden=false;
    $('teamBoards').replaceChildren();renderRows($('teamBoards'),res.boards);
    filterRows();
    $('directoryStatus').textContent=res.boards.length?'최근 등록순 · '+res.boards.length+'건':'공동 저장소에 등록된 검사표가 없습니다.';
  } catch(e) {
    $('directoryStatus').textContent=e.message;$('connectTeam').hidden=false;
    throw e;
  } finally {listing=false;$('reloadTeam').disabled=false;}
}
$('connectTeam').onclick=()=>formDialog('공동 검사표 목록 연결',[inputField('code','검사표 등록 코드','password','',100)],async form=>{
  await loadDirectory({code:String(form.get('code')).trim()});
},'목록 열기');
$('copyTeam').onclick=async()=>{
  const url=new URL(location.href);url.hash='team='+team;
  try {await navigator.clipboard.writeText(url.href);notify('현장 공용 링크를 복사했습니다.');}
  catch {window.prompt('현장 공용 링크를 복사하세요.',url.href);}
};
$('reloadTeam').onclick=()=>loadDirectory({team}).catch(err);
async function showLocalBoards() {
  const moved=stored(localStorage,'tc-moved:'+Store.scope,[]);
  const keys=(await Store.localBoards()).filter(k=>!moved.includes(k));
  const history=stored(localStorage,'tc-history:local',[]);
  for (const localKey of keys) {
    const item=history.find(entry=>entry.key===localKey);
    const snapshot=item || await Store.readLocal(localKey);
    const button=document.createElement('button');
    button.className='history-row';button.textContent=snapshot.meta.part+' · '+snapshot.meta.date+' · 공동 목록으로 옮기기';
    button.dataset.part=snapshot.meta.part;
    button.onclick=()=>formDialog('검사표 공동 등록',[inputField('code','검사표 등록 코드','password','',100)],async form=>{
      const doc=await Store.readLocal(localKey);
      const res=await Store.request({action:'create',key:localKey,meta:doc.meta,image:doc.image,events:doc.events,code:String(form.get('code')).trim()});
      rememberTeam(res.team);
      try {localStorage.setItem('tc-moved:'+Store.scope,JSON.stringify([...moved,localKey]));} catch {}
      go(localKey);
    },'공동 목록으로 옮기기');
    $('localBoards').append(button);
  }
  $('recover').hidden=!keys.length;
  filterRows();
}
function decode(src) {
  return new Promise((resolve,reject)=>{
    const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('이미지를 열 수 없습니다.'));img.src=src;
  });
}
async function chooseFile(file) {
  const turn=++selection;upload=null;createKey=uid();
  $('preview').hidden=true;$('fileTitle').textContent='이미지 선택';$('fileHint').textContent='클릭하거나 파일을 여기로 끌어오세요';
  if (!file) return;
  try {
    if (!['image/png','image/jpeg'].includes(file.type) || file.size>6*1024*1024) throw new Error('6 MB 이하의 PNG 또는 JPG 파일을 선택하세요.');
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);
    });
    TC.checkImage(data); const img=await decode(data);
    if (img.naturalWidth*img.naturalHeight>24000000 || Math.max(img.naturalWidth,img.naturalHeight)>16384) throw new Error('이미지 해상도를 2400만 화소, 한 변 16384픽셀 이하로 줄여 주세요.');
    if (turn!==selection) return;
    upload=data;$('preview').src=data;$('preview').hidden=false;
    $('fileTitle').textContent=file.name;$('fileHint').textContent='다른 이미지로 변경';
    $('part').value=file.name.replace(/\.[^.]+$/,'').slice(0,60);
  } catch(e){ if(turn===selection) err(e); }
}
$('file').onchange=e=>chooseFile(e.target.files[0]);
for (const name of ['dragover','dragleave','drop']) $('drop').addEventListener(name,e=>{
  e.preventDefault();$('drop').classList.toggle('active',name==='dragover');
  if(name==='drop') chooseFile(e.dataTransfer.files[0]);
});
$('createForm').oninput=e=>{if(e.target.id!=='code') createKey=uid();};
$('createForm').onsubmit=async e=>{
  e.preventDefault();if(busy) return;
  if(!upload){$('registerError').textContent='먼저 검사표 이미지를 선택하세요.';return;}
  busy=true;$('createBtn').disabled=true;$('createBtn').textContent='등록 중…';
  const target=createKey;
  try {
    const meta=TC.metadata({part:$('part').value,qty:$('qty').valueAsNumber,line:$('line').value,date:$('date').value});
    const created=await Store.request({action:'create',key:target,meta,image:upload,code:$('code').value.trim()});
    if(created?.team) rememberTeam(created.team);
    $('createForm').reset();$('date').value=meta.date;
    await chooseFile(null);
    go(target);
  } catch(e){err(e);} finally{busy=false;$('createBtn').disabled=false;$('createBtn').textContent='검사표 등록';}
};
function persist() {
  try { sessionStorage.setItem(draftKey(),JSON.stringify({selected,adds,removes,flight})); }
  catch { notify('이 탭의 임시 보관이 제한되어 있습니다. 탭을 닫기 전에 저장하세요.',true); }
}
function chooseWorker(worker){
  selected=worker.id;
  try{localStorage.setItem(workerPref,JSON.stringify(worker.name));}catch{}
  persist();
}
async function restoreWorker(){
  const current=state.workers.find(w=>w.id===selected);
  const name=stored(localStorage,workerPref,'');
  if(!name){if(current)chooseWorker(current);return;}
  // An unfinished batch must retain its original author until it is saved.
  if(count() || flight)return;
  let worker=state.workers.find(w=>w.name===name);
  if(!worker){
    selected='';
    await Store.request({action:'change',key,cmd:{id:uid(),kind:'worker',name}});
    const delta=await Store.request({action:'sync',key,since:state.version});
    delta.events.forEach(event=>TC.apply(state,event));
    worker=state.workers.find(w=>w.name===name);
  }
  if(worker){selected=worker.id;persist();}
}
const count=()=>adds.length+removes.length;
function visibleMarks() {
  const hidden=new Set(removes), existing=new Set(state.stickers.map(s=>s.id));
  return state.stickers.filter(s=>!hidden.has(s.id)).concat(adds.filter(s=>!existing.has(s.id)));
}
function mark(x,y) {
  if (!state || busy) return;
  if (!selected){notify('먼저 작업자의 이름을 선택하거나 등록하세요.');return;}
  if (flight){notify('저장을 다시 눌러 이전 요청을 확인하세요.');return;}
  if (count()>=100){notify('현재 스티커를 먼저 저장하세요.');return;}
  adds.push({id:uid(),worker:selected,x,y});persist();render();
}
const board=inspectionCanvas($('canvas'),$('stage'),mark,z=>$('fit').textContent=Math.round(z*100)+'%');
function render() {
  if(!state) return;
  const m=state.meta, marks=visibleMarks(), total=count();
  $('workPart').textContent=m.part;$('details').textContent=m.date+'  ·  '+m.line+'  ·  '+m.qty.toLocaleString('ko-KR')+'개';
  const worker=state.workers.find(w=>w.id===selected);
  $('pickWorker').textContent=worker?'이름 · '+worker.name:'이름 선택';
  $('pickWorker').style.borderLeft=worker?'7px solid '+worker.color:'';
  $('pickWorker').disabled=busy || !!total;$('newWorker').disabled=busy || !!total;
  $('memo').textContent=state.memo?'메모 ●':'메모';$('memo').disabled=busy;
  $('lookup').disabled=$('register').disabled=busy || !!total;
  $('plus').disabled=$('minus').disabled=$('fit').disabled=false;
  $('undo').disabled=busy || !!flight || !selected || !marks.some(s=>s.worker===selected);
  $('save').disabled=busy || !total;$('save').lastChild.textContent=flight && !busy?'저장 재시도':'저장';
  $('dirty').textContent=busy?'처리 중…':flight?'저장 확인 필요':total?'미저장 '+total+'건':'저장 완료';
  $('editMeta').disabled=busy;$('download').disabled=busy || !!total;
  $('share').disabled=!Store.shared;$('share').title=Store.shared?'현재 검사표 링크 복사':'이 기기 전용 모드';
  board.draw(state,marks);
}
async function sync(first=false) {
  if(syncing) return syncing;
  syncing=(async()=>{
    const res=await Store.request({action:'sync',key,since:state?.version || 0,image:first});
    if(first) {
      const img=await decode(res.image);state=TC.initial(res.meta);$('canvas').hidden=false;$('emptyStage').hidden=true;board.load(img);
      const draft=stored(sessionStorage,draftKey(),{});
      selected=draft.selected || '';adds=draft.adds || [];removes=draft.removes || [];flight=draft.flight || null;
    }
    res.events.forEach(event=>TC.apply(state,event));
    if(selected && !state.workers.some(w=>w.id===selected)) selected='';
    if(first) {
      try{await restoreWorker();}catch(e){notify('이름 자동 선택 실패 · '+e.message,true);}
    }
    $('syncStatus').textContent=(Store.shared?'공동 검사표':'이 기기 전용')+' · '+new Date().toLocaleTimeString('ko-KR')+' 확인';
    render();
  })().catch(e=>{$('syncStatus').textContent='갱신 실패 · 연결을 확인하세요';throw e;}).finally(()=>{syncing=null;});
  return syncing;
}
async function change(cmd) {
  if(syncing) await syncing;
  await Store.request({action:'change',key,cmd});
  await sync();
}
async function run(fn) {
  if(busy)return;
  busy=true;render();
  try{await fn();}catch(e){err(e);}finally{busy=false;render();}
}
$('pickWorker').onclick=()=>{
  if(!state.workers.length){$('newWorker').click();return;}
  const label=document.createElement('label'),select=document.createElement('select');
  select.name='worker';
  select.replaceChildren(...state.workers.map(w=>new Option(w.name,w.id)));
  select.value=selected || state.workers[0].id;label.append('작업자',select);
  formDialog('이름 선택',[label],async form=>{chooseWorker(state.workers.find(w=>w.id===form.get('worker')));},'선택');
};
$('memo').onclick=()=>{
  const label=document.createElement('label'),area=document.createElement('textarea');
  const previous=state.memo;
  area.name='memo';area.value=previous;area.maxLength=2000;label.append('공유 메모',area);
  formDialog('검사표 메모',[label],async form=>{
    try{await change({kind:'memo',id:uid(),previous,text:form.get('memo')});}
    catch(e){await sync();throw e;}
  });
};
$('undo').onclick=()=>{
  if(adds.length) adds.pop();
  else {
    if(count()>=100){notify('현재 변경 사항을 먼저 저장하세요.');return;}
    const last=visibleMarks().filter(s=>s.worker===selected).at(-1);
    if(last) removes.push(last.id);
  }
  persist();render();
};
$('save').onclick=()=>run(async()=>{
  flight ||= {kind:'marks',id:uid(),worker:selected,add:adds.map(s=>({...s})),remove:[...removes]};
  persist();await change(flight);adds=[];removes=[];flight=null;persist();notify('스티커를 저장했습니다.');
});
function inputField(name,title,type,value,max) {
  const label=document.createElement('label'), input=document.createElement('input');
  input.name=name;input.type=type;input.value=value;input.required=true;
  if(type==='number'){input.min=1;input.max=999999999;input.step=1;}else input.maxLength=max;
  label.append(title,input);return label;
}
function formDialog(title,fields,submit,action='저장') {
  const dialog=$('dialog'), host=$('dialogFields'), form=$('dialogForm');
  $('dialogTitle').textContent=title;$('dialogOk').textContent=action;host.replaceChildren(...fields);
  const alert=document.createElement('p');alert.className='dialog-error';alert.setAttribute('role','alert');host.append(alert);
  let sending=false;
  dialog.oncancel=e=>{if(sending)e.preventDefault();};
  form.onsubmit=async e=>{
    e.preventDefault();if(sending)return;sending=busy=true;render();$('dialogOk').disabled=$('cancel').disabled=true;
    try{await submit(new FormData(form));dialog.close();}
    catch(e){alert.textContent=e.message;}
    finally{sending=busy=false;$('dialogOk').disabled=$('cancel').disabled=false;render();}
  };
  dialog.showModal();host.querySelector('input')?.focus();
}
$('cancel').onclick=()=>$('dialog').close();
$('newWorker').onclick=()=>{
  formDialog('작업자 이름 등록',[inputField('name','이름','text','',16)],async data=>{
    const name=String(data.get('name')).trim();await change({kind:'worker',id:uid(),name});
    chooseWorker(state.workers.find(w=>w.name===name));
  },'이름 등록');
};
$('editMeta').onclick=()=>{
  const before={qty:state.meta.qty,line:state.meta.line};
  formDialog('생산정보 수정',[inputField('qty','생산수량','number',before.qty),inputField('line','라인','text',before.line,32)],async data=>{
    const next={qty:Number(data.get('qty')),line:String(data.get('line')).trim()};
    const patch=Object.fromEntries(Object.entries(next).filter(([k,v])=>v!==before[k]));
    try{await change({kind:'meta',id:uid(),before,patch});}
    catch(e){await sync();Object.assign(before,{qty:state.meta.qty,line:state.meta.line});
      for(const k of ['qty','line']) $('dialogForm').elements[k].value=before[k];throw e;}
  });
};
$('plus').onclick=()=>board.scale(1.4);$('minus').onclick=()=>board.scale(1/1.4);$('fit').onclick=()=>board.fit();
$('register').onclick=()=>{$('registerError').textContent='';$('registerPopup').showModal();};
$('lookup').onclick=()=>{
  $('lookupPopup').showModal();$('query').focus();filterRows();
  if(!Store.shared)listLocalBoards().catch(err);
  if(team && Store.shared)loadDirectory({team}).catch(err);
};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('share').onclick=async()=>{
  try{await navigator.clipboard.writeText(location.href);notify('검사표 링크를 복사했습니다.');}
  catch {window.prompt('검사표 공유 링크를 복사하세요.',location.href);}
};
$('download').onclick=()=>run(async()=>{
  await sync();board.draw(state,state.stickers);
  const blob=await new Promise(resolve=>$('canvas').toBlob(resolve,'image/jpeg',.96));
  if(!blob)throw new Error('JPG를 생성할 수 없습니다.');
  const url=URL.createObjectURL(blob), link=document.createElement('a'),m=state.meta;
  link.href=url;link.download=[m.part,m.date,m.line,'취합'].join('_').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.jpg';
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
});
async function start() {
  $('mode').textContent=Store.shared?'Google 공동 저장':'이 기기 전용';
  $('codeField').hidden=!Store.shared;$('code').required=Store.shared;
  const now=new Date();$('date').value=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
    if(Store.shared){
      $('directory').hidden=false;
      $('directoryStatus').textContent='작업자는 담당자가 전달한 현장 공용 링크를 열어 주세요. 등록 담당자는 등록 코드로 목록을 연결할 수 있습니다.';
      showLocalBoards().catch(err);
      if(teamLink)rememberTeam(teamLink[1]);
      const refresh=()=>{if(team && $('lookupPopup').open && !document.hidden && !$('dialog').open)loadDirectory({team}).catch(()=>{});};
      setInterval(refresh,20000);document.addEventListener('visibilitychange',refresh);
    }
  await openBoard();
  const refresh=()=>{if(state && !busy && !document.hidden) sync().catch(()=>{});};
  setInterval(refresh,Store.shared?12000:3000);
  document.addEventListener('visibilitychange',refresh);
}
async function openBoard(){
  for(const id of ['save','newWorker','editMeta','download','undo','pickWorker','share','memo','plus','minus','fit']) $(id).disabled=true;
  if(!key){return;}
  $('syncStatus').textContent='검사표 불러오는 중…';
  $('register').disabled=$('lookup').disabled=true;
  try {await sync(true);}
  catch(e){err(e);$('syncStatus').textContent='검사표를 열 수 없습니다. 링크 또는 연결을 확인한 뒤 새로고침하세요.';return;}
  finally { $('register').disabled=$('lookup').disabled=busy || !!count(); }
}
start().catch(err);
