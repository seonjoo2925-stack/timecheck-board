/* 스프레드시트에 연결된 Apps Script에서 setup을 한 번 실행한다. */
function setup() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('BOOK_ID',book.getId());
  if (!props.getProperty('CREATE_KEY')) props.setProperty('CREATE_KEY',Utilities.getUuid());
  ensureTab_(book,'검사표',['검사표 ID','최초 생산정보 JSON']);
  ensureTab_(book,'원본이미지',['검사표 ID','순번','원본 데이터']);
  const guide = ensureTab_(book,'운영안내',['항목','내용']);
  guide.getRange(2,1,3,2).setValues([
    ['검사표 등록 코드',props.getProperty('CREATE_KEY')],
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
function doPost(e) {
  let result;
  try {
    const req = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const book = SpreadsheetApp.openById(props.getProperty('BOOK_ID'));
    TC.uid(req.key);
    // 공유 링크의 비밀값은 시트에 기록하지 않는다.
    const key = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,req.key)
      .map(b => ('0'+((b+256)%256).toString(16)).slice(-2)).join('');
    if (req.action === 'sync') result = read_(book,key,req);
    else {
      const lock = LockService.getScriptLock();
      lock.waitLock(25000);
      try {
        if (req.action === 'create') {
          if (!req.code || req.code !== props.getProperty('CREATE_KEY')) throw new Error('검사표 등록 코드를 확인하세요.');
          create_(book,key,req);
          result = {ok:true};
        } else if (req.action === 'change') {
          result = change_(book,key,req);
        } else throw new Error('지원하지 않는 요청입니다.');
      } finally { try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); } }
    }
  } catch (error) { result = {error:String(error.message || error)}; }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
function create_(book,key,req) {
  const boards = book.getSheetByName('검사표');
  if (findRecord_(boards,key)) return;
  const meta = TC.metadata(req.meta);
  const image = TC.checkImage(req.image);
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
  ensureTab_(book,'기록_'+key.slice(0,32),['변경 ID','작업 기록 JSON']);
  SpreadsheetApp.flush();
  boards.appendRow([key,JSON.stringify(meta)]);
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
  return {ok:true};
}
