/* 검사표의 공통 규칙. 브라우저와 Google Apps Script에서 같은 파일을 사용한다. */
var TC = (() => {
  const colors = ['#096756','#a14024','#385b9c','#823e86','#76560d','#a62656','#285d71','#526724','#694da0','#884f34','#12788a','#434b79'];
  const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
  function label(value, max, name) {
    requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, name + '을(를) 확인하세요.');
    return value.trim();
  }
  function quantity(value) {
    requireValue(Number.isSafeInteger(value) && value > 0 && value <= 999999999, '생산수량은 1~999999999 사이의 정수로 입력하세요.');
    return value;
  }
  function uid(value) {
    requireValue(typeof value === 'string' && /^[a-f0-9]{32}$/.test(value), '기록 식별자가 올바르지 않습니다.');
    return value;
  }
  function metadata(input) {
    const date = String(input.date);
    requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date+'T12:00:00Z').toISOString().slice(0,10) === date, '생산일자를 확인하세요.');
    return {part:label(input.part,60,'품번'), qty:quantity(input.qty), line:label(input.line,32,'라인'), date};
  }
  function initial(meta) {
    return {meta:metadata(meta), workers:[], stickers:[], memo:'', version:0};
  }
  function apply(state,event) {
    if (event.kind === 'worker') state.workers.push(event.worker);
    if (event.kind === 'meta') Object.assign(state.meta,event.patch);
    if (event.kind === 'memo') state.memo=event.text;
    if (event.kind === 'marks') {
      const removed = new Set(event.remove);
      state.stickers = state.stickers.filter(s => !removed.has(s.id)).concat(event.add);
    }
    state.version++;
    return state;
  }
  function eventFor(state,cmd) {
    const base = {id:uid(cmd.id), kind:cmd.kind, time:new Date().toISOString()};
    if (cmd.kind==='memo') {
      requireValue(typeof cmd.text==='string' && cmd.text.length<=2000,'메모는 2000자까지 입력할 수 있습니다.');
      if (state.memo===cmd.text) return null;
      requireValue(state.memo===cmd.previous,'다른 작업자가 메모를 변경했습니다. 창을 닫고 최신 메모를 확인하세요.');
      return {...base,text:cmd.text,previous:state.memo};
    }
    if (cmd.kind === 'worker') {
      const name = label(cmd.name,16,'이름');
      if (state.workers.some(w => w.name === name)) return null;
      const n = state.workers.length;
      const color = colors[n] || 'hsl(' + ((n*137.508)%360).toFixed(2) + ',54%,32%)';
      return {...base,worker:{id:base.id,name,color}};
    }
    if (cmd.kind === 'meta') {
      const patch = {};
      for (const key of ['qty','line']) {
        if (!Object.prototype.hasOwnProperty.call(cmd.patch,key)) continue;
        const value = key === 'qty' ? quantity(cmd.patch[key]) : label(cmd.patch[key],32,'라인');
        if (state.meta[key] === value) continue;
        requireValue(state.meta[key] === cmd.before[key], '다른 작업자가 생산정보를 변경했습니다. 최신 값을 확인하고 다시 수정하세요.');
        patch[key] = value;
      }
      return Object.keys(patch).length ? {...base,patch} : null;
    }
    requireValue(cmd.kind === 'marks' && state.workers.some(w => w.id === cmd.worker), '작업자를 먼저 선택하세요.');
    requireValue(Array.isArray(cmd.add) && Array.isArray(cmd.remove) && cmd.add.length + cmd.remove.length <= 100, '한 번에 스티커 100건까지 저장할 수 있습니다.');
    const known = new Set(state.stickers.map(s => s.id));
    const remove = [...new Set(cmd.remove.map(uid))];
    const deleting = new Set(remove);
    requireValue(!state.stickers.some(s => deleting.has(s.id) && s.worker !== cmd.worker), '현재 작업자의 스티커만 되돌릴 수 있습니다.');
    const add = cmd.add.map(s => {
      uid(s.id);
      requireValue(!known.has(s.id) && !deleting.has(s.id) && [s.x,s.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1), '스티커 위치 또는 중복 기록을 확인하세요.');
      known.add(s.id);
      return {id:s.id,worker:cmd.worker,x:s.x,y:s.y};
    });
    return {...base,worker:cmd.worker,add,remove};
  }
  function checkImage(data) {
    requireValue(typeof data === 'string' && data.length <= 8*1024*1024+23 && /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)/.test(data), '6MB 이하의 PNG 또는 JPG 이미지를 선택하세요.');
    return data;
  }
  return {initial,apply,eventFor,metadata,uid,checkImage};
})();
