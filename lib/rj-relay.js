// ROADJOB — 알리고 문자 중계 호출 (rj-v9)
// 쓰는 곳: api/send-sms.js (문의 알림) · api/rc-notify.js (퀵 주문 고객 알림 · 채용 알림)
//
// 왜 — 알리고는 등록된 고정 IP 만 받는다. 사장님이 알리고 등록 IP 를 가비아 중계 서버(코스로드)로 바꿔서
//   Vercel 에서 알리고를 직접 부르면 Vercel IP 가 무엇이든 -101 「인증오류-IP」 로 막힌다(12-06 실측 13.125.158.69).
//   → 코스로드 중계(relay.cosroad.com, 1.201.109.4)를 「로드잡 손님」 으로 거쳐 나간다.
//   근거: 깃허브_업로드용 「로드잡_중계사용안내_87A.md」(코스로드87-A, 12-06).
//
// 중계 약속 (안내문 그대로)
//   · POST {RELAY_URL}/a/sms · 머리말 X-Relay-Token: <로드잡 토큰> · Content-Type 은 종전 알리고와 같은 form-urlencoded
//   · 몸통 = 종전 알리고 몸통 그대로(key·user_id·sender·receiver·msg·msg_type·title)
//   · 응답 = 알리고 응답 그대로(상태·몸통). 중계 자체 오류는 {"ok":false} 와 상태
//     401 토큰 · 403 허용 목록 밖(아이디 freezon·발신번호 아닌 것) · 404 경로 · 413 64KB · 415 form 아님
//     429 로드잡 몫 상한(1분 120 · 1시간 1,200) · 502/504 알리고까지 못 감/20초 초과
//   · ★ 재시도 0 — 문자는 두 번 보내면 두 번 간다. 504 여도 알리고에는 이미 갔을 수 있다.
//     이 파일과 부르는 곳 어디에도 자동 재시도·되풀이를 두지 않는다. 실패는 기록하고 사람이 다시 누른다.
//
// Vercel 환경변수: RELAY_URL (중계 주소) · RELAY_TOKEN (로드잡 토큰 — 값은 코드·로그·보고 어디에도 적지 않는다)
// ★ 토큰·키·번호·본문은 로그에 넣지 않는다(상태·알리고 결과 코드만).

/* 중계 주소 — RELAY_URL 이 바탕 주소(https://relay.cosroad.com)든 /a/sms 까지 적힌 것이든 같은 곳으로.
   https 가 아니면 쓰지 않는다(알리고 키가 몸통에 들어 있으므로). */
function relaySmsUrl() {
  const raw = String(process.env.RELAY_URL || '').trim().replace(/\/+$/, '').replace(/\/a\/(sms|alimtalk)$/, '');
  if (!/^https:\/\/[^/?#]+$/.test(raw)) return '';
  return raw + '/a/sms';
}

/* 중계 설정이 있는지 — 부르는 곳에서 발송 전에 확인(없으면 500, 알리고로 안 나감) */
export function relayReady() {
  return !!(relaySmsUrl() && String(process.env.RELAY_TOKEN || '').trim());
}

/* 문자 한 통 — form(URLSearchParams, 종전 알리고 몸통) 을 중계로 한 번만 보낸다.
   반환: { status, data } — data 는 알리고 응답(성공 판정은 부르는 곳이 종전대로 result_code === '1').
   중계 오류·형식 깨짐이면 data 에 result_code 가 없다 → 실패로 처리됨. */
export async function relaySms(form, tag) {
  const url = relaySmsUrl();
  const token = String(process.env.RELAY_TOKEN || '').trim();
  if (!url || !token) {
    console.error('[relay]', tag || '', '중계 설정 누락 (RELAY_URL / RELAY_TOKEN)');
    return { status: 0, data: {} };
  }
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'X-Relay-Token': token },
    body: form.toString()
  });
  const raw = await r.text();
  let data = {};
  try { data = JSON.parse(raw) || {}; } catch (e) { data = {}; }
  if (r.status !== 200 || String(data.result_code) !== '1') {
    console.error('[relay]', tag || '', '상태', r.status, '알리고', data.result_code, String(data.message || '').slice(0, 100));
  }
  return { status: r.status, data: data };
}
