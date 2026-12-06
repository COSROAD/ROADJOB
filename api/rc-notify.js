// ═══════════════════════════════════════════════════════════
//  ROADJOB 알림 문자 (알리고 SMS)
//
//  보안 설계
//   1. 알리고 키는 Vercel 환경변수에만 있음 (앱에는 없음)
//   2. 로그인한 사용자만 호출 가능 (Firebase ID 토큰 검증)
//   3. 문자 내용·받는 사람을 앱이 정할 수 없음.
//      서버가 서비스 계정(관리자) 권한으로 Firestore 원본을 읽어서 만든다.
//   4. 같은 알림은 한 번만 발송 (중복·스팸·요금폭탄 차단)
//   5. 알리고로는 코스로드 중계(lib/rj-relay.js)를 거쳐 나간다 — rj-v9. 재시도 없음.
//
//  Vercel 환경변수
//   ALIGO_KEY, ALIGO_USER_ID, ALIGO_SENDER
//   RELAY_URL, RELAY_TOKEN  코스로드 알리고 중계(로드잡 손님)
//   RC_SA_EMAIL  서비스 계정 client_email
//   RC_SA_KEY    서비스 계정 private_key
// ═══════════════════════════════════════════════════════════

import crypto from 'crypto';
import { relayReady, relaySms } from '../lib/rj-relay.js';

const RC_PROJECT = 'roadcrew-1e9cd';
const RC_WEB_KEY = 'AIzaSyBUed_pgSzq6kmtZ3y5fPexV-7mEGzJSuw';
const FS = `https://firestore.googleapis.com/v1/projects/${RC_PROJECT}/databases/(default)/documents`;
/* 허용 출처 (rj-v11) — 로드잡 앱이 열리는 주소 3개. roadjob.vercel.app 이 빠져 있어 그 주소로 연 앱에서
   채용·퀵 알림이 CORS(사전 요청)에서 막혔다(코드탭 실측 12-03). 옛 로드크루 주소 2개는 정리.
   ※ 이것은 브라우저용 CORS 설정 — 진짜 문지기는 아래 로그인 토큰 확인이다. */
const ALLOWED = ['https://roadjob.co.kr', 'https://www.roadjob.co.kr', 'https://roadjob.vercel.app'];

let _tok = null;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function adminToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_tok && _tok.exp > now + 60) return _tok.token;

  const email = process.env.RC_SA_EMAIL;
  let key = (process.env.RC_SA_KEY || '').replace(/\\n/g, '\n').trim();
  if (!email || !key) throw new Error('서비스 계정 설정 누락 (RC_SA_EMAIL / RC_SA_KEY)');

  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600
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
  if (!j.access_token) throw new Error('관리자 토큰 발급 실패: ' + JSON.stringify(j));
  _tok = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return _tok.token;
}

function flat(doc) {
  const f = (doc && doc.fields) || {};
  const o = {};
  for (const k in f) {
    const v = f[k];
    o[k] = v.stringValue ?? v.integerValue ?? v.doubleValue ?? v.booleanValue ?? v.timestampValue ?? null;
  }
  return o;
}

async function fsGet(path) {
  const t = await adminToken();
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: 'Bearer ' + t } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('Firestore 읽기 실패 (' + r.status + ') ' + path);
  return flat(await r.json());
}

async function fsMark(path, field) {
  const t = await adminToken();
  await fetch(`${FS}/${path}?updateMask.fieldPaths=${field}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { [field]: { timestampValue: new Date().toISOString() } } })
  });
}

function fmt(p) {
  return String(p || '').replace(/(\d{3})(\d{3,4})(\d{4})/, '$1-$2-$3');
}

function byteLen(s) {
  let n = 0;
  for (const ch of String(s)) n += ch.charCodeAt(0) < 128 ? 1 : 2;
  return n;
}

const TPL = {
  apply: (a) =>
    '[로드잡] 새 지원자\n\n'
    + '공고: ' + (a.jobTitle || '-') + '\n'
    + '기사: ' + (a.driverName || '-') + '\n'
    + '연락처: ' + fmt(a.driverPhone) + '\n\n'
    + '앱에서 지원자 프로필을 확인하세요.\nroadjob.co.kr',
  offer: (a) =>
    '[로드잡] 채용 제안이 도착했습니다\n\n'
    + '업체: ' + (a.company || '-') + '\n'
    + '공고: ' + (a.jobTitle || '-') + '\n\n'
    + '앱에서 내용을 확인해 주세요.\nroadjob.co.kr',
  hired: (a) =>
    '[로드잡] 채용이 확정되었습니다\n\n'
    + '업체: ' + (a.company || '-') + '\n'
    + '공고: ' + (a.jobTitle || '-') + '\n\n'
    + '업체에서 곧 연락드릴 예정입니다.\nroadjob.co.kr',
  contact: (a) =>
    '[로드잡] 업체가 연락을 준비 중입니다\n\n'
    + '업체: ' + (a.company || '-') + '\n'
    + '공고: ' + (a.jobTitle || '-') + '\n\n'
    + '전화를 받아 주세요.\nroadjob.co.kr',
  rejected: (a) =>
    '[로드잡] 지원 결과 안내\n\n'
    + '공고: ' + (a.jobTitle || '-') + '\n\n'
    + '아쉽게도 이번에는 함께하지 못하게 되었습니다.\n'
    + '다른 좋은 공고가 많이 있습니다.\nroadjob.co.kr',

  /* 기사가 채용 제안을 수락 -> 업체에 알림 */
  accepted: (a) =>
    '[로드잡] 기사님이 제안을 수락했습니다\n\n'
    + '공고: ' + (a.jobTitle || '-') + '\n'
    + '기사: ' + (a.driverName || '-') + '\n'
    + '연락처: ' + fmt(a.driverPhone) + '\n\n'
    + '기사님께 연락해 주세요.\nroadjob.co.kr'
};

/* ── 퀵 주문 문자 (orders) — 모두 고객에게 간다 ── */
const OTPL = {
  order_accepted: (o) =>
    '[로드잡] 기사님이 배정되었습니다\n\n'
    + '기사: ' + (o.driverName || '-') + '\n'
    + '연락처: ' + fmt(o.driverPhone) + '\n'
    + '차량: ' + (o.vehicle || '-') + '\n'
    + '요금: ' + Number(o.fare || 0).toLocaleString() + '원\n\n'
    + '요금은 기사님께 직접 결제해 주세요.\nroadjob.co.kr',

  order_picked: (o) =>
    '[로드잡] 물품을 픽업했습니다\n\n'
    + '기사: ' + (o.driverName || '-') + '\n'
    + '연락처: ' + fmt(o.driverPhone) + '\n'
    + '도착지: ' + (o.toName || '-') + '\n\n'
    + '배송을 시작합니다.\nroadjob.co.kr',

  order_done: (o) =>
    '[로드잡] 배송이 완료되었습니다\n\n'
    + '도착지: ' + (o.toName || '-') + '\n'
    + '요금: ' + Number(o.fare || 0).toLocaleString() + '원\n\n'
    + '이용해 주셔서 감사합니다.\nroadjob.co.kr',

  order_soon: (o) =>
    '[로드잡] 기사님이 곧 도착합니다\n\n'
    + '기사: ' + (o.driverName || '-') + '\n'
    + '연락처: ' + fmt(o.driverPhone) + '\n'
    + '도착지: ' + (o.toName || '-') + '\n\n'
    + '수령 준비 부탁드립니다.\n'
    + '요금 ' + Number(o.fare || 0).toLocaleString() + '원을 준비해 주세요.\nroadjob.co.kr',

  order_canceled: (o) =>
    '[로드잡] 주문이 취소되었습니다\n\n'
    + '출발: ' + (o.fromName || '-') + '\n'
    + '도착: ' + (o.toName || '-') + '\n\n'
    + '다시 주문하실 수 있습니다.\nroadjob.co.kr'
};

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  res.setHeader('Access-Control-Allow-Origin', ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: 'POST만 허용' });

  try {
    const { idToken, appId, kind, test } = req.body || {};
    /* 테스트 버전이면 test_ 컬렉션을 읽는다 (앱의 col() 과 동일) */
    const col = function(name){ return test ? 'test_' + name : name; };
    if (!idToken || !appId || !kind) return res.status(400).json({ ok: false, message: '필수 항목 누락' });
    const isOrder = !!OTPL[kind];
    if (!TPL[kind] && !isOrder) return res.status(400).json({ ok: false, message: '알 수 없는 종류: ' + kind });

    const KEY = process.env.ALIGO_KEY;
    const USERID = process.env.ALIGO_USER_ID;
    const SENDER = process.env.ALIGO_SENDER;
    if (!KEY || !USERID || !SENDER || !relayReady()) return res.status(500).json({ ok: false, message: '서버에 알리고 설정이 없습니다.' });

    const vr = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + RC_WEB_KEY, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken })
    });
    const vj = await vr.json();
    const uid = vj && vj.users && vj.users[0] && vj.users[0].localId;
    if (!uid) return res.status(401).json({ ok: false, message: '로그인이 필요합니다.' });

    /* ══ 퀵 주문 알림 (orders) ══ */
    if (isOrder) {
      const oPath = col('orders') + '/' + encodeURIComponent(appId);
      const o = await fsGet(oPath);
      if (!o) return res.status(404).json({ ok: false, message: '주문을 찾을 수 없습니다.' });

      /* 취소는 고객·기사 둘 다, 나머지는 배정된 기사만 보낼 수 있다 */
      const allowed = (kind === 'order_canceled')
        ? (uid === o.customerId || uid === o.driverId)
        : (uid === o.driverId);
      if (!allowed) return res.status(403).json({ ok: false, message: '권한이 없습니다.' });

      const oMark = 'sms_' + kind;
      if (o[oMark]) return res.status(200).json({ ok: true, skipped: true, message: '이미 발송된 알림입니다.' });

      let oTo = String(o.customerPhone || '').replace(/[^0-9]/g, '');
      if (!/^01[0-9]{8,9}$/.test(oTo)) {
        return res.status(200).json({ ok: false, message: '고객 번호가 없어 문자를 보내지 않았습니다.' });
      }

      const oMsg = OTPL[kind](o);
      const oForm = new URLSearchParams();
      oForm.append('key', KEY);
      oForm.append('user_id', USERID);
      oForm.append('sender', SENDER);
      oForm.append('receiver', oTo);
      oForm.append('msg', oMsg);
      oForm.append('msg_type', byteLen(oMsg) > 90 ? 'LMS' : 'SMS');
      oForm.append('title', '로드잡');

      const { data: oD } = await relaySms(oForm, 'rc-notify order');   // 중계 1회 — 재시도 없음
      const oSent = String(oD.result_code) === '1';
      if (oSent) await fsMark(oPath, oMark).catch(function(){});

      return res.status(200).json({
        ok: oSent,
        message: oSent ? '문자를 보냈습니다.' : ('문자 발송 실패: ' + (oD.message || '')),
        aligo: oD
      });
    }

    /* ══ 채용 알림 (applications) ══ */
    const appPath = col('applications') + '/' + encodeURIComponent(appId);
    const a = await fsGet(appPath);
    if (!a) return res.status(404).json({ ok: false, message: '지원 내역을 찾을 수 없습니다.' });

    /* 기사가 보내는 알림: apply(지원), accepted(제안 수락) -> 업체에게 간다
       업체가 보내는 알림: offer(제안), hired/contact/rejected(상태변경) -> 기사에게 간다 */
    const fromDriver = (kind === 'apply' || kind === 'accepted');
    if (fromDriver) {
      if (uid !== a.driverId) return res.status(403).json({ ok: false, message: '권한이 없습니다.' });
    } else {
      if (uid !== a.companyId) return res.status(403).json({ ok: false, message: '권한이 없습니다.' });
    }

    const mark = 'sms_' + kind;
    if (a[mark]) return res.status(200).json({ ok: true, skipped: true, message: '이미 발송된 알림입니다.' });

    let to = '';
    if (fromDriver) {
      const c = await fsGet(col('companies') + '/' + encodeURIComponent(a.companyId || ''));
      to = (c && c.phone) || '';
    } else {
      to = a.driverPhone || '';
    }
    to = String(to).replace(/[^0-9]/g, '');
    if (!/^01[0-9]{8,9}$/.test(to)) {
      return res.status(200).json({ ok: false, message: '받는 사람 번호가 없어 문자를 보내지 않았습니다.' });
    }

    const msg = TPL[kind](a);
    const form = new URLSearchParams();
    form.append('key', KEY);
    form.append('user_id', USERID);
    form.append('sender', SENDER);
    form.append('receiver', to);
    form.append('msg', msg);
    form.append('msg_type', byteLen(msg) > 90 ? 'LMS' : 'SMS');
    form.append('title', '로드잡');

    const { data } = await relaySms(form, 'rc-notify app');   // 중계 1회 — 재시도 없음
    const sent = String(data.result_code) === '1';
    if (sent) await fsMark(appPath, mark).catch(function(){});

    return res.status(200).json({
      ok: sent,
      message: sent ? '문자를 보냈습니다.' : ('문자 발송 실패: ' + (data.message || '')),
      aligo: data
    });
  } catch (e) {
    console.error('rc-notify 오류:', e);
    return res.status(500).json({ ok: false, message: '서버 오류: ' + (e && e.message ? e.message : String(e)) });
  }
}
