const Store = (() => {
  const endpoint = String(window.TIMECHECK_API || '').trim();
  let database;
  function openLocal() {
    if (!database) database = new Promise((resolve,reject) => {
      const req = indexedDB.open('timecheck-boards-v1',1);
      req.onupgradeneeded = () => req.result.createObjectStore('boards');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return database;
  }
  async function local(req) {
    const db = await openLocal();
    return new Promise((resolve,reject) => {
      let result, failure;
      const tx = db.transaction('boards',req.action === 'sync' ? 'readonly' : 'readwrite');
      const table = tx.objectStore('boards');
      const get = table.get(req.key);
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error || new Error('기기 저장에 실패했습니다.'));
      get.onsuccess = () => {
        try {
          const doc = get.result;
          if (req.action === 'create') {
            if (!doc) table.add({meta:TC.metadata(req.meta),image:TC.checkImage(req.image),events:[]},req.key);
          } else {
            if (!doc) throw new Error('이 기기에 해당 검사표가 없습니다.');
            if (req.action === 'sync') {
              result = {meta:doc.meta,events:doc.events.slice(req.since || 0)};
              if (req.image) result.image = doc.image;
            } else if (!doc.events.some(e => e.id === req.cmd.id)) {
              const state = doc.events.reduce(TC.apply,TC.initial(doc.meta));
              const event = TC.eventFor(state,req.cmd);
              if (event) { doc.events.push(event); table.put(doc,req.key); }
            }
          }
        } catch (error) { failure = error; tx.abort(); }
      };
    });
  }
  async function request(req) {
    if (!endpoint) return local(req);
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint)) throw new Error('config.js에 배포된 Google 웹 앱의 /exec 주소를 입력하세요.');
    let result;
    try {
      const response = await fetch(endpoint,{method:'POST',credentials:'omit',redirect:'follow',
        headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(req),signal:AbortSignal.timeout(65000)});
      if (!response.ok) throw new Error();
      result = await response.json();
    } catch { throw new Error('Google 저장소에 연결할 수 없습니다. 네트워크와 웹 앱 배포 설정을 확인한 뒤 다시 시도하세요.'); }
    if (result.error) throw new Error(result.error);
    return result;
  }
  async function localBoards() {
    const db=await openLocal();
    return new Promise((resolve,reject)=>{
      const keys=db.transaction('boards').objectStore('boards').getAllKeys();
      keys.onsuccess=()=>resolve(keys.result);
      keys.onerror=()=>reject(keys.error);
    });
  }
  return {request,localBoards,readLocal:key=>local({action:'sync',key,image:true}),shared:Boolean(endpoint),scope:endpoint || 'local'};
})();
