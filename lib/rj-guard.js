// ROADJOB — 돈 나가는 서버 문지기 (rj-v8)
// 쓰는 곳: api/send-sms.js · api/helper-chat.js · api/rc-quick.js(rj-v13, openGate 만) · api/rj-geo.js(rj-v17, openGate) · lib/rj-geolog.js(adminToken·kstDay)   (api/rc-notify.js 는 이미 로그인 토큰으로 막혀 있어 안 씀)
//
// 왜 — rj-v7 까지 두 서버는 Origin 헤더 한 줄만 봤다. Origin 은 브라우저 밖(curl 등)에서
//   마음대로 적을 수 있어, 누구나 알리고 계정으로 아무 번호에 문자를 보내거나 AI 요금을 쓸 수 있었다.
//   (코스로드 창 전달문 11-04 · 코스로드 lib/send-guard.js v266 과 같은 생각)
//   이 파일은 「하루 몇 번까지」를 서버가 Firestore 에 세어 지킨다.
//
// ★ api/ 밖에 둔 이유 — Vercel 공식 문서: 공용 코드는 api/ 밖에 두고 함수에서 import 한다
//   (api/ 안에 두면 그 자체가 주소가 된다). 코스로드 lib/ 와 같은 자리.
// ★ npm 의존성 없음 — rc-notify.js 와 같은 REST + 서비스 계정 JWT 방식.
// ★ 번호·본문·키 원문은 응답에도 로그에도 넣지 않는다.
//
// ── 공식 명세 대조 (검증 3원칙 A) — Firestore REST v1 ─────────────────────────
//   POST https://firestore.googleapis.com/v1/projects/{p}/databases/(default)/documents:commit
//   writes[] : 「Always executed atomically and in order」
//   Write    : update(Document) + updateMask(fieldPaths) + updateTransforms[]
//              (updateTransforms 는 update 와 함께일 때만 쓸 수 있다)
//   FieldTransform.increment : 「Adds the given value to the field's current value」
//                              「if the field does not yet exist ... set the field to the given value」
//   응답     : writeResults[i].transformResults[] = 각 FieldTransform 결과(같은 순서)
//   범위     : https://www.googleapis.com/auth/datastore
//   → 문서가 없으면 만들고(update, 전제조건 없음), n 을 원자적으로 +1 하고, 더한 뒤 값을 받는다.
// ────────────────────────────────────────────────────────────────────────────

import crypto from 'crypto';

const RC_PROJECT = 'roadcrew-1e9cd';   // 절대 변경 금지(규칙.md 함정)
const DB = `projects/${RC_PROJECT}/databases/(default)`;

/* 서버 전용 컬렉션 — 앱(클라이언트)은 읽지도 쓰지도 않는다.
   Firestore 콘솔 규칙에 이 컬렉션을 허용하는 줄이 없어야 한다(없으면 기본 거부). */
export const GUARD_COL = 'rj_guard';

/* 허용 출처 — 브라우저용 CORS 설정일 뿐, 진짜 문지기는 아래 하루 상한이다.
   로드잡 주소만 둔다(코스로드 주소·옛 로드크루 주소는 로드잡 서버를 부르지 않는다). */
export const ALLOWED = ['https://roadjob.co.kr', 'https://www.roadjob.co.kr', 'https://roadjob.vercel.app'];

/* ── 상한 (전부 여기 한 곳 — 사장님 결정 11-04) ── */
export const SMS_INQ_PER_DAY = 50;    // 문의 알림 문자 — 전체 합계, 하루
export const AI_PER_DAY      = 300;   // 로디 AI 호출 — 전체 합계, 하루

let _tok = null;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* 서비스 계정 토큰 — api/rc-notify.js adminToken() 과 같은 코드·같은 환경변수(RC_SA_EMAIL·RC_SA_KEY)
   rj-v17: lib/rj-geolog.js 도 쓰도록 export */
export async function adminToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_tok && _tok.exp > now + 60) return _tok.token;
  const email = process.env.RC_SA_EMAIL;
  const key = (process.env.RC_SA_KEY || '').replace(/\\n/g, '\n').trim();
  if (!email || !key) throw new Error('서비스 계정 설정 누락 (RC_SA_EMAIL / RC_SA_KEY)');
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(header + '.' + claim);
  const sig = b64url(signer.sign(key));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: header + '.' + claim + '.' + sig
    })
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('관리자 토큰 발급 실패');
  _tok = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return _tok.token;
}

/* 한국 날짜 (YYYY-MM-DD) — 상한은 한국 자정에 0 부터 다시 */
export function kstDay(ms) {
  return new Date((ms == null ? Date.now() : ms) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/* 하루 세기 — rj_guard/{name}_{한국날짜}.n 을 원자적으로 +1 하고 더한 뒤 값을 돌려준다.
   세기 실패(Firestore 오류)면 0 — 부르는 쪽이 「모름」 으로 다룬다. (rj-v10: dailyHit 에서 떼어 냄, 동작 같음) */
export async function dailyCount(name) {
  const id = name + '_' + kstDay();
  try {
    const t = await adminToken();
    const r = await fetch(`https://firestore.googleapis.com/v1/${DB}/documents:commit`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [{
          update: { name: `${DB}/documents/${GUARD_COL}/${id}`,
                    fields: { day: { stringValue: id.slice(-10) } } },
          updateMask: { fieldPaths: ['day'] },
          updateTransforms: [
            { fieldPath: 'n', increment: { integerValue: '1' } },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }
          ]
        }]
      })
    });
    if (!r.ok) { console.error('[rj-guard] 세기 실패', name, r.status); return 0; }
    const j = await r.json();
    const tr = j && j.writeResults && j.writeResults[0] && j.writeResults[0].transformResults;
    const n = Number(tr && tr[0] && tr[0].integerValue);
    if (!Number.isFinite(n)) { console.error('[rj-guard] 세기 결과 없음', name); return 0; }
    return n;
  } catch (e) {
    console.error('[rj-guard] 세기 오류', name, e && e.message);
    return 0;
  }
}

/* 하루 상한 — 더한 뒤 값이 max 를 넘으면 막는다.
   반환: true 통과 / false 막힘.  세기 실패(0)도 막는다 — 돈 나가는 쪽은 닫힌 채로 실패. */
export async function dailyHit(name, max) {
  const n = await dailyCount(name);
  return n >= 1 && n <= max;
}

/* 공통 머리 — CORS·메서드·출처. 막혔으면 이미 응답을 보낸 뒤 true */
export function openGate(req, res) {
  const origin = (req.headers && req.headers.origin) || '';
  res.setHeader('Access-Control-Allow-Origin', ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return true; }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, message: 'POST만 허용됩니다.' }); return true; }
  if (!ALLOWED.includes(origin)) { res.status(403).json({ ok: false, message: '허용되지 않은 출처입니다.' }); return true; }
  return false;
}
