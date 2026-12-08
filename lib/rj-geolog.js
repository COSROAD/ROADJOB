// ROADJOB — 위치정보 이용·제공사실 확인자료 · 위치 동의 기록 (rj-v17)
// 쓰는 곳: api/rj-geo.js(기록) · api/rj-geo-purge.js(6개월 뒤 삭제)
//
// 왜 — 위치기반서비스사업 신고(주식회사 프리존 · 코스로드와 함께, 12-08 사장님 「권고대로」).
//   방미통위 사업계획서 양식: 위치를 받을 때마다 대상·취득경로·제공 서비스·제공받는 자·초 단위 시각을 남긴다.
//   ★ 좌표는 남기지 않는다. 서버만 쓴다(앱은 이 컬렉션을 읽지도 쓰지도 않는다 — 콘솔 규칙에 허용 줄이 없어야 함).
//
// 컬렉션
//   rj_geo_log      확인자료 — kind 'recv'(받음) · 'provide'(제공). 6개월(183일) 뒤 api/rj-geo-purge 가 지운다.
//   rj_geo_consent  위치 동의 켬·끔 이력 — 지우지 않는다(동의 증빙). 시험판은 test:true.
//
// ★ npm 의존성 없음 — Firestore REST + 서비스 계정(lib/rj-guard.js adminToken).
// ★ 전화번호·좌표·키 원문은 기록에도 로그에도 넣지 않는다.

import crypto from 'crypto';
import { adminToken, kstDay } from './rj-guard.js';

export const RC_PROJECT = 'roadcrew-1e9cd';   // 절대 변경 금지
export const DB = `projects/${RC_PROJECT}/databases/(default)`;
export const FSURL = `https://firestore.googleapis.com/v1/${DB}`;
/* 공개 웹 키 — index.html firebaseConfig.apiKey 와 같은 값(공개용). api/rc-notify.js 와 같은 방식으로 로그인 토큰을 확인한다 */
const RC_WEB_KEY = 'AIzaSyBUed_pgSzq6kmtZ3y5fPexV-7mEGzJSuw';

export const LOG_COL = 'rj_geo_log';
export const CONSENT_COL = 'rj_geo_consent';
export const KEEP_DAYS = 183;   // 6개월
export const GEO_PER_DAY = 200; // rj-v17 보완: uid 하나가 하루에 남길 수 있는 기록(받음·동의·출처·제공 합계) — 넘으면 429

/* 제공 서비스 — 코드값 → 사업계획서에 적는 이름 */
export const SVC = {
  near:   '퀵 일감 가까운 순 정렬(기사)',
  pickup: '퀵 출발지 자동 입력(업체)',
  dispatch: '퀵 배차 — 출발지 위치를 배차 기사에게 제공'
};

/* 취득경로 — 앱은 웹 브라우저 Geolocation API 만 쓴다. 기기 종류(User-Agent)로 OS 위치 공급자를 적는다 */
export function geoPath(ua) {
  const s = String(ua || '');
  if (/Android/i.test(s)) return { path: 'google', pathLabel: 'Google(Android 위치 서비스 · 웹 Geolocation API)' };
  if (/iPhone|iPad|iPod/i.test(s)) return { path: 'apple', pathLabel: 'Apple(iOS Core Location · 웹 Geolocation API)' };
  return { path: 'other', pathLabel: '기타(PC 등 브라우저 · 웹 Geolocation API)' };
}

export function geoPathLabel(path) {
  return path === 'google' ? geoPath('Android').pathLabel
       : path === 'apple'  ? geoPath('iPhone').pathLabel
       : path === 'other'  ? geoPath('').pathLabel : '';
}

/* 한국 시각 초 단위 'YYYY-MM-DD HH:MM:SS' — 읽기 쉬운 사본(원본은 at = 서버 시각) */
export function kstSec(ms) {
  return new Date((ms == null ? Date.now() : ms) + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/* 로그인 토큰 → uid (없으면 '') */
export async function verifyUid(idToken) {
  if (!idToken) return '';
  try {
    const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + RC_WEB_KEY, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken })
    });
    const j = await r.json();
    return (j && j.users && j.users[0] && j.users[0].localId) || '';
  } catch (e) { return ''; }
}

/* JS 값 → Firestore 값 */
function fv(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
function fields(obj) { const o = {}; for (const k in obj) o[k] = fv(obj[k]); return o; }

/* commit 한 번 */
export async function commit(writes) {
  const t = await adminToken();
  const r = await fetch(`${FSURL}/documents:commit`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes })
  });
  return r;
}

/* 문서 하나 읽기 → { name, fields } 또는 null */
export async function getDoc(path) {
  const t = await adminToken();
  const r = await fetch(`${FSURL}/documents/${path}`, { headers: { Authorization: 'Bearer ' + t } });
  if (!r.ok) return null;
  return r.json();
}
export function str(doc, k) { const f = doc && doc.fields && doc.fields[k]; return f ? (f.stringValue || '') : ''; }

/* 새 기록 한 줄 — at 은 서버 시각(REQUEST_TIME, 초 아래까지). id 를 주면 같은 id 는 한 번만(있으면 그대로 둠) */
export async function addLog(col, data, id) {
  const docId = id || crypto.randomUUID().replace(/-/g, '');
  const r = await commit([{
    update: { name: `${DB}/documents/${col}/${docId}`, fields: fields(Object.assign({ atKst: kstSec(), day: kstDay() }, data)) },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }]
  }]);
  if (r.ok) return { ok: true, id: docId };
  /* 같은 id 가 이미 있으면(중복 호출) 성공으로 본다 — 409 ALREADY_EXISTS 만(rj-v17 보완: 400 형식 오류는 실패로) */
  if (id && r.status === 409) return { ok: true, id: docId, dup: true };
  console.error('[rj-geolog] 기록 실패', col, r.status);
  return { ok: false };
}

/* 프로필 문서에 동의 값·시각 — 문서가 있을 때만(없으면 건너뜀) */
export async function setProfileGeo(col, uid, on) {
  const r = await commit([{
    update: { name: `${DB}/documents/${col}/${uid}`, fields: fields({ agreeGeo: !!on }) },
    updateMask: { fieldPaths: ['agreeGeo'] },
    currentDocument: { exists: true },
    updateTransforms: [{ fieldPath: 'agreeGeoAt', setToServerValue: 'REQUEST_TIME' }]
  }]);
  return r.ok;
}

/* 한 필드 범위로 찾기 (단일 필드 색인 — 따로 색인 만들 필요 없음) */
export async function runRange(collectionId, field, lo, hi, kind, limit) {
  const t = await adminToken();
  const val = (x) => kind === 'ts' ? { timestampValue: x } : { stringValue: x };
  const filters = [{ fieldFilter: { field: { fieldPath: field }, op: 'LESS_THAN', value: val(hi) } }];
  if (lo) filters.push({ fieldFilter: { field: { fieldPath: field }, op: 'GREATER_THAN_OR_EQUAL', value: val(lo) } });
  const r = await fetch(`${FSURL}/documents:runQuery`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId }],
      where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } },
      orderBy: [{ field: { fieldPath: field }, direction: 'ASCENDING' }],
      limit: limit || 400
    } })
  });
  if (!r.ok) { console.error('[rj-geolog] 찾기 실패', collectionId, field, r.status); return []; }
  const j = await r.json();
  return (Array.isArray(j) ? j : []).filter(x => x && x.document).map(x => x.document);
}
