/* 스프레드시트에 연결된 Apps Script에서 setup을 한 번 실행한다. */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('BOOK_ID',book.getId());
  if (!props.getProperty('CREATE_KEY')) props.setProperty('CREATE_KEY',Utilities.getUuid());
  ensureTab_(book,'검사표',['검사표 ID','최초 생산정보 JSON']);
  ensureTab_(book,'원본이미지',['검사표 ID','순번','원본 데이터']);
  const existingGuide = book.getSheetByName('운영안내');
  const guide = ensureTab_(book,'운영안내',['항목','내용']);
  const savedCode = existingGuide ? guide.getRange('B2').getDisplayValue() : Utilities.getUuid();
  guide.getRange('B2').setNumberFormat('@');
  guide.getRange(2,1,3,2).setValues([
    ['검사표 등록 코드',savedCode],
    ['사용 방법','새 검사표를 개설할 때만 등록 코드를 입력하세요.'],
    ['작업자 접속','검사표 화면에서 링크 복사를 눌러 작업자에게 전달하세요.']
  ]);
  guide.setColumnWidth(1,155);
  guide.setColumnWidth(2,490);
}
function ensureTab_(book,name,headers) {
  const tab = book.getSheetByName(name) || book.insertSheet(name);
  if (!tab.getLastRow()) {
    if (tab.getMaxColumns() > headers.length) tab.deleteColumns(headers.length+1, tab.getMaxColumns()-headers.length);
    tab.appendRow(headers);
    tab.setFrozenRows(1);
  }
  return tab;
}
function findRecord_(tab, key) {
  const last = tab.getLastRow();
  if (last < 2) return null;
  return tab.getRange(2,1,last-1,1).createTextFinder(key).matchEntireCell(true).findNext();
}
function hex_(bytes) {
  return bytes.map(b => ('0'+((b+256)%256).toString(16)).slice(-2)).join('');
}
function sign_(label,secret) {
  return hex_(Utilities.computeHmacSha256Signature(label,secret)).slice(0,32);
}
function boardKey_(input,secret) {
  if (typeof input === 'string' && /^[a-f0-9]{64}\.[a-f0-9]{32}$/.test(input)) {
    const [key,signature] = input.split('.');
    if (sign_('board:'+key,secret) === signature) return key;
    throw new Error('유효하지 않은 검사표 링크입니다.');
  }
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,TC.uid(input)));
}
function listBoards_(book,secret) {
  const boards=book.getSheetByName('검사표');
  const n=boards.getLastRow()-1;
  if (!n) return [];
  const cols=Math.min(3,boards.getMaxColumns());
  return boards.getRange(2,1,n,cols).getValues().reverse().map(([id,original,current])=>{
    const meta=JSON.parse(current || original);
    if (!current) {
      const log=book.getSheetByName('기록_'+id.slice(0,32));
      for (const event of events_(log,0)) if (event.kind==='meta') Object.assign(meta,event.patch);
    }
    return {key:id+'.'+sign_('board:'+id,secret),meta};
  });
}
function validCode_(book,code) {
  if (typeof code!=='string' || !code.trim()) return false;
  const guide=book.getSheetByName('운영안내');
  return !!guide && guide.getRange('B2').getDisplayValue().trim()===code.trim();
}
function dispatch_(req) {
  const props=PropertiesService.getScriptProperties();
  const secret=props.getProperty('CREATE_KEY');
  if (!secret) throw new Error('저장소 초기화가 필요합니다.');
  const team=sign_('directory:v1',secret);
  const book=SpreadsheetApp.openById(props.getProperty('BOOK_ID'));
  if (req.action==='directory') {
    if (req.team!==team && !validCode_(book,req.code)) throw new Error('담당자가 공유한 현장 공용 링크 또는 등록 코드를 확인하세요.');
    return {team,boards:listBoards_(book,secret)};
  }
  if (req.action==='create') TC.uid(req.key);
  const key=boardKey_(req.key,secret);
  if (req.action==='sync') return read_(book,key,req);
  const lock=LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (req.action==='create') {
      if (!validCode_(book,req.code)) throw new Error('검사표 등록 코드를 확인하세요.');
      create_(book,key,req);
      return {ok:true,team};
    }
    if (req.action==='change') return change_(book,key,req);
    throw new Error('지원하지 않는 요청입니다.');
  } finally { try {SpreadsheetApp.flush();} finally {lock.releaseLock();} }
}
function doPost(e) {
  let result;
  try {result=dispatch_(JSON.parse(e.postData.contents));}
  catch (error) {result={error:String(error.message || error)};}
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
function currentColumn_(boards) {
  if (boards.getMaxColumns()<3) boards.insertColumnAfter(2);
  if (!boards.getRange(1,3).getValue()) boards.getRange(1,3).setValue('현재 생산정보 JSON');
}
function importLog_(meta,events) {
  const state=TC.initial(meta), rows=[], ids=new Set();
  for (const source of events || []) {
    const cmd={...source,name:source.worker?.name,before:state.meta};
    const event=TC.eventFor(state,cmd);
    if (!event || ids.has(event.id)) throw new Error('기기에 저장된 작업 기록을 확인하세요.');
    ids.add(event.id);
    event.time=new Date(source.time).toISOString();
    TC.apply(state,event);
    rows.push([event.id,JSON.stringify(event)]);
  }
  return {rows,meta:state.meta};
}
function create_(book,key,req) {
  const boards = book.getSheetByName('검사표');
  if (findRecord_(boards,key)) return;
  const meta = TC.metadata(req.meta);
  const image = TC.checkImage(req.image);
  const imported=importLog_(meta,req.events);
  const tab = book.getSheetByName('원본이미지');
  const pieces = image.match(/.{1,40000}/g);
  // 순번과 접두사를 함께 저장해 숫자/수식 자동 변환을 예방한다.
  const rows = pieces.map((chunk,i) => [key,i,'~'+chunk]);
  const previous = tab.getRange('A:A').createTextFinder(key).matchEntireCell(true).findAll();
  // 최초 등록이 중단된 경우 해당 검사표의 미완성 조각만 정리한다.
  previous.reverse().forEach(cell => tab.deleteRow(cell.getRow()));
  const last = tab.getLastRow();
  const missing = last+rows.length-tab.getMaxRows();
  if (missing>0) tab.insertRowsAfter(tab.getMaxRows(),missing);
  tab.getRange(last+1,1,rows.length,3).setValues(rows);
  const log=ensureTab_(book,'기록_'+key.slice(0,32),['변경 ID','작업 기록 JSON']);
  if (log.getLastRow()>1) log.getRange(2,1,log.getLastRow()-1,2).clearContent();
  if (imported.rows.length) {
    const extra=imported.rows.length+1-log.getMaxRows();
    if (extra>0) log.insertRowsAfter(log.getMaxRows(),extra);
    log.getRange(2,1,imported.rows.length,2).setValues(imported.rows);
  }
  currentColumn_(boards);
  SpreadsheetApp.flush();
  boards.appendRow([key,JSON.stringify(meta),JSON.stringify(imported.meta)]);
}
function context_(book,key) {
  const boards = book.getSheetByName('검사표');
  const row = findRecord_(boards,key);
  if (!row) throw new Error('검사표를 찾을 수 없습니다. 공유 링크를 확인하세요.');
  return {meta:JSON.parse(boards.getRange(row.getRow(),2).getValue()), log:book.getSheetByName('기록_'+key.slice(0,32))};
}
function events_(log,since) {
  const count = log.getLastRow()-1-since;
  if (count < 0) throw new Error('검사표를 다시 열어 주세요.');
  return count ? log.getRange(since+2,2,count,1).getValues().map(row => JSON.parse(row[0])) : [];
}
function read_(book,key,req) {
  const ctx = context_(book,key);
  const since = Number.isSafeInteger(req.since) && req.since >= 0 ? req.since : 0;
  const result = {meta:ctx.meta,events:events_(ctx.log,since)};
  if (req.image) {
    const tab = book.getSheetByName('원본이미지');
    const hits = tab.getRange('A:A').createTextFinder(key).matchEntireCell(true).findAll();
    if (!hits.length) throw new Error('원본 이미지를 찾을 수 없습니다.');
    result.image = tab.getRange(hits[0].getRow(),2,hits.length,2).getValues()
      .sort((a,b) => a[0]-b[0]).map(row => row[1].slice(1)).join('');
  }
  return result;
}
function change_(book,key,req) {
  const ctx = context_(book,key);
  const id = TC.uid(req.cmd.id);
  if (!findRecord_(ctx.log,id)) {
    const state = events_(ctx.log,0).reduce(TC.apply,TC.initial(ctx.meta));
    const event = TC.eventFor(state,req.cmd);
    if (event) ctx.log.appendRow([id,JSON.stringify(event)]);
  }
  if (req.cmd.kind==='meta') {
    const boards=book.getSheetByName('검사표');
    currentColumn_(boards);
    const updated=events_(ctx.log,0).reduce(TC.apply,TC.initial(ctx.meta)).meta;
    boards.getRange(findRecord_(boards,key).getRow(),3).setValue(JSON.stringify(updated));
  }
  return {ok:true};
}
