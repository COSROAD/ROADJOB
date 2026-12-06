// ROADJOB — 문의 알림 문자 (알리고 SMS/LMS)   rj-v8 에서 전면 교체
// 쓰는 곳: index.html sendInquiry() (로디 「문의 보내기」) 한 곳뿐 — 받는 사람은 사장님 한 명.
//
// 보안 설계 (rj-v8, 코스로드 창 전달문 11-04 「문자 서버 구멍」)
//   1. 받는 번호를 앱이 정할 수 없다 — 서버 환경변수 RJ_OWNER_PHONE 로 고정.
//   2. 본문도 앱이 통째로 정할 수 없다 — 서버가 정해진 틀로 만든다(앞머리 고정·길이 자름).
//   3. 하루 전체 50건 상한을 서버가 Firestore(rj_guard)에 세어 지킨다 (lib/rj-guard.js).
//   4. 알리고 키는 Vercel 환경변수에만 — 요청 본문의 키는 쓰지 않는다(옛 대체 경로 삭제).
//   5. 로그인은 요구하지 않는다(사장님 결정 11-04: 비로그인 방문자 문의도 받는다) —
//      받는 번호가 고정이라 악용돼도 사장님 폰에 상한만큼만 간다.
//
// Vercel 환경변수: ALIGO_KEY, ALIGO_USER_ID, ALIGO_SENDER, RJ_OWNER_PHONE(새로), RC_SA_EMAIL, RC_SA_KEY

import { openGate, dailyHit, SMS_INQ_PER_DAY } from '../lib/rj-guard.js';

const TYPES = ['사용법', '개선', '오류'];

/* 한 줄로 · 길이 자름 — 줄바꿈으로 틀을 흉내 내지 못하게 */
function one(v, max) {
  return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function byteLen(s) {
  let n = 0;
  for (const ch of String(s)) n += ch.charCodeAt(0) < 128 ? 1 : 2;
  return n;
}

export default async function handler(req, res) {
  if (openGate(req, res)) return;

  try {
    const b = req.body || {};
    const roleText = (b.role === 'company') ? '업체' : '기사';
    const type = TYPES.includes(b.type) ? b.type : '사용법';
    const name = one(b.name, 20);
    const text = one(b.text, 40);                                    // 문자에는 앞 40자만 (전문은 rj_inquiries)
    const contact = String(b.contact == null ? '' : b.contact).replace(/[^0-9\-+]/g, '').slice(0, 20);
    if (!text) return res.status(400).json({ ok: false, message: '문의 내용이 비었습니다.' });

    const KEY = process.env.ALIGO_KEY, USERID = process.env.ALIGO_USER_ID, SENDER = process.env.ALIGO_SENDER;
    const TO = String(process.env.RJ_OWNER_PHONE || '').replace(/[^0-9]/g, '');
    if (!KEY || !USERID || !SENDER || !/^01[0-9]{8,9}$/.test(TO)) {
      console.error('[send-sms] 서버 설정 누락 (ALIGO_* 또는 RJ_OWNER_PHONE)');
      return res.status(500).json({ ok: false, message: '서버 설정이 없습니다.' });
    }

    if (!(await dailyHit('sms_inq', SMS_INQ_PER_DAY))) {
      return res.status(429).json({ ok: false, message: '오늘 보낼 수 있는 문의 알림 수를 넘었습니다.' });
    }

    /* ⚠ 진단용 (임시) — 알리고 -101(IP 차단) 대조용 실제 발신 IP. 알리고 등록 끝나면 이 두 줄 제거 (CLAUDE.md ④) */
    const myIp = await fetch('https://api.ipify.org').then(r => r.text()).catch(() => '확인실패');
    console.error('[send-sms] 발신 IP:', myIp);

    const msg = '[로드잡 문의] (' + roleText + (name ? '/' + name : '') + ') ' + type + ' — ' + text
              + (contact ? '\n회신: ' + contact : '');

    const form = new URLSearchParams();
    form.append('key', KEY);
    form.append('user_id', USERID);
    form.append('sender', SENDER);
    form.append('receiver', TO);
    form.append('msg', msg);
    form.append('msg_type', byteLen(msg) > 90 ? 'LMS' : 'SMS');
    form.append('title', '로드잡 문의');

    const r = await fetch('https://apis.aligo.in/send/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: form.toString()
    });
    const d = await r.json();
    const sent = String(d.result_code) === '1';
    if (!sent) console.error('[send-sms] 알리고 실패', d.result_code, String(d.message || '').slice(0, 100));
    return res.status(200).json({ ok: sent, message: sent ? '보냈습니다.' : '문자 발송 실패' });
  } catch (e) {
    console.error('[send-sms] 서버 오류', e && e.message);
    return res.status(500).json({ ok: false, message: '서버 오류' });
  }
}
