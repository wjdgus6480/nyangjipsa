/**
 * ============================================================
 *  냥집사 콘텐츠 스튜디오 — Google Sheets 조회 + 분석 실행 웹앱
 * ------------------------------------------------------------
 *  - step0~step6(냥집사 마케팅 자동화)과 같은 프로젝트에 "추가"하는 파일입니다.
 *  - 조회(listSheets·readSheet)는 읽기만 합니다 (getSheetByName, getDisplayValues).
 *  - runAnalysis 는 관리자 화면의 [지금 분석하기] 버튼용: 메뉴의 [전체 분석 (1 → 4)] 과 같은 runAll() 을 실행합니다
 *    (1_키워드조사 ~ 4_검색트렌드 탭을 다시 씀, 콘텐츠 생성·메일 발송은 하지 않음). 동시에 두 번 돌지 않게 잠금.
 *  - generateContent 는 [콘텐츠 제작하기]: 고른 키워드(최대 5개)·형식으로 5_냥집사콘텐츠 에 초안 행을 추가 (NVIDIA)
 *  - setContentStatus 는 초안 삭제(상태 '삭제'로 숨김)·되살리기('검수 대기'). 행을 지우지 않아 발행 기록의 행 번호가 그대로 유지됨
 *  - 메뉴(onOpen)·트리거·메일·AI 호출을 건드리지 않습니다.
 *  - 함수·변수 이름은 모두 contentStudio_ / CONTENT_STUDIO_ 로 시작해 기존 이름과 겹치지 않습니다.
 *  - 호출자는 냥집사 백엔드뿐입니다. 스크립트 속성 CONTENT_STUDIO_SECRET 과 같은 비밀값을 본문에 보내야 합니다.
 *
 *  요청 (POST, JSON 본문)
 *    { "action": "listSheets", "secret": "…", "params": {} }
 *    { "action": "readSheet",  "secret": "…", "params": { "name": "2_관심도분석" } }
 *    { "action": "runAnalysis", "secret": "…", "params": {} }   → 끝나면 { ok: true, data: { seconds } }
 *    { "action": "generateContent", "secret": "…", "params": { "keywords": ["고양이 설사"], "formats": ["릴스"], "force": false } }
 *        → { ok: true, data: { made, skipped: [...], seconds } }
 *    { "action": "setContentStatus", "secret": "…", "params": { "row": 7, "keyword": "고양이 설사", "status": "삭제" } }
 *  응답
 *    { "ok": true,  "data": … }
 *    { "ok": false, "error": { "code": "unauthorized | not_allowed | sheet_not_found | bad_request | busy | analysis_failed | row_mismatch | internal" } }
 * ============================================================
 */

// 조회를 허용하는 냥집사 탭 ('설정' 탭은 메일 주소, '근거자료'는 검수 전 자료라 제외). 백엔드 gas.rs ALLOWED_SHEETS 와 같아야 함
var CONTENT_STUDIO_SHEETS = ['1_키워드조사', '2_관심도분석', '3_연관키워드', '4_검색트렌드', '5_냥집사콘텐츠', '6_성과리포트'];
var CONTENT_STUDIO_MAX_ROWS = 500;
var CONTENT_STUDIO_MAX_COLS = 30;
var CONTENT_STUDIO_MAX_CELL = 2000;

/** 웹앱 입구 (백엔드만 호출) */
function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) || '{}';
    var body = JSON.parse(raw);
    if (!contentStudio_checkSecret_(body.secret)) {
      return contentStudio_json_({ ok: false, error: { code: 'unauthorized' } });
    }
    var params = body.params || {};
    if (body.action === 'listSheets') {
      return contentStudio_json_({ ok: true, data: { sheets: contentStudio_listSheets_() } });
    }
    if (body.action === 'readSheet') {
      return contentStudio_json_(contentStudio_readSheet_(String(params.name || '')));
    }
    if (body.action === 'runAnalysis') {
      return contentStudio_json_(contentStudio_runAnalysis_());
    }
    if (body.action === 'generateContent') {
      return contentStudio_json_(contentStudio_generate_(params));
    }
    if (body.action === 'setContentStatus') {
      return contentStudio_json_(contentStudio_setStatus_(params));
    }
    return contentStudio_json_({ ok: false, error: { code: 'bad_request' } });
  } catch (err) {
    // 요청 본문(비밀값 포함)은 로그에 남기지 않음
    console.error('content studio: ' + (err && err.message ? err.message : err));
    return contentStudio_json_({ ok: false, error: { code: 'internal' } });
  }
}

/** 비밀값 확인 (길이가 같은 문자열을 끝까지 비교) */
function contentStudio_checkSecret_(given) {
  var expected = PropertiesService.getScriptProperties().getProperty('CONTENT_STUDIO_SECRET');
  if (!expected || expected.length < 16 || typeof given !== 'string') return false;
  if (given.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  }
  return diff === 0;
}

/** 허용 목록 중 실제로 있는 탭과 크기 */
function contentStudio_listSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = [];
  CONTENT_STUDIO_SHEETS.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh) out.push({ name: name, rows: sh.getLastRow(), cols: sh.getLastColumn() });
  });
  return out;
}

/** 탭 하나를 화면에 보이는 문자열 그대로 읽기 (최대 500행 × 30열, 셀 2000자) */
function contentStudio_readSheet_(name) {
  if (CONTENT_STUDIO_SHEETS.indexOf(name) === -1) {
    return { ok: false, error: { code: 'not_allowed' } };
  }
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) return { ok: false, error: { code: 'sheet_not_found' } };

  var totalRows = sh.getLastRow();
  var totalCols = sh.getLastColumn();
  var rows = [];
  var truncated = totalRows > CONTENT_STUDIO_MAX_ROWS || totalCols > CONTENT_STUDIO_MAX_COLS;
  if (totalRows > 0 && totalCols > 0) {
    var r = Math.min(totalRows, CONTENT_STUDIO_MAX_ROWS);
    var c = Math.min(totalCols, CONTENT_STUDIO_MAX_COLS);
    rows = sh.getRange(1, 1, r, c).getDisplayValues().map(function (row) {
      return row.map(function (cell) {
        var s = String(cell);
        if (s.length > CONTENT_STUDIO_MAX_CELL) {
          truncated = true;
          return s.slice(0, CONTENT_STUDIO_MAX_CELL) + '…';
        }
        return s;
      });
    });
  }
  return {
    ok: true,
    data: { name: name, total_rows: totalRows, total_cols: totalCols, rows: rows, truncated: truncated },
  };
}

/** 분석 1 → 4 실행 (runAll). 이미 돌고 있으면 busy */
function contentStudio_runAnalysis_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, error: { code: 'busy' } };
  var start = new Date().getTime();
  try {
    runAll();
    return { ok: true, data: { seconds: Math.round((new Date().getTime() - start) / 1000) } };
  } catch (err) {
    console.error('content studio runAnalysis: ' + (err && err.message ? err.message : err));
    return { ok: false, error: { code: 'analysis_failed', message: String(err && err.message ? err.message : err).slice(0, 200) } };
  } finally {
    lock.releaseLock();
  }
}

/** 고른 키워드·형식으로 콘텐츠 만들기 (step5 buildContent_). 키워드 최대 5개 */
function contentStudio_generate_(params) {
  var keywords = (params.keywords || []).map(String).filter(function (k) { return k.trim(); }).slice(0, 5);
  if (!keywords.length) return { ok: false, error: { code: 'bad_request' } };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, error: { code: 'busy' } };
  var start = new Date().getTime();
  try {
    var r = buildContent_({ keywords: keywords, formats: params.formats || null, force: params.force === true });
    return { ok: true, data: { made: r.made, skipped: r.skipped, seconds: Math.round((new Date().getTime() - start) / 1000) } };
  } catch (err) {
    console.error('content studio generate: ' + (err && err.message ? err.message : err));
    return { ok: false, error: { code: 'analysis_failed' } };
  } finally {
    lock.releaseLock();
  }
}

/** 초안 삭제(숨김)·되살리기. 행의 키워드가 화면에서 본 것과 같을 때만 바꿈 (그 사이 시트가 바뀌었으면 row_mismatch) */
function contentStudio_setStatus_(params) {
  var row = Number(params.row);
  var status = String(params.status || '');
  if (!(row >= 2) || ['삭제', '검수 대기'].indexOf(status) === -1) return { ok: false, error: { code: 'bad_request' } };
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('5_냥집사콘텐츠');
  if (!sh) return { ok: false, error: { code: 'sheet_not_found' } };
  if (row > sh.getLastRow()) return { ok: false, error: { code: 'row_mismatch' } };
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  var kCol = header.indexOf('키워드') + 1;
  var sCol = header.indexOf('상태') + 1;
  if (!kCol || !sCol) return { ok: false, error: { code: 'sheet_not_found' } };
  if (String(sh.getRange(row, kCol).getValue()).trim() !== String(params.keyword || '').trim()) {
    return { ok: false, error: { code: 'row_mismatch' } };
  }
  sh.getRange(row, sCol).setValue(status);
  return { ok: true, data: { row: row, status: status } };
}

function contentStudio_json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
