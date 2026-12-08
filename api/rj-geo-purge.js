// ═══════════════════════════════════════════════════════════
//  ROADJOB 위치 기록 정리 (rj-v17) — Vercel 예약 작업(cron) 하루 1번
//
//  1. rj_geo_log(확인자료) 중 at 이 183일(6개월)보다 오래된 것 → 문서 삭제
//  2. 주문(orders · test_orders) 중 완료(doneAt)·취소(canceledAt) 뒤 183일이 지난 것 → 좌표 4개만 삭제
//     (fromLat·fromLon·toLat·toLon) · 주소·이름·요금 등은 남김 · coordPurgedAt 표시
//     — 범위: [지난번 기준, 이번 기준). 지난번 기준은 rj_guard/geo_purge 에 남긴다(처음이면 2026-01-01부터).
//       예약 작업이 며칠 빠져도 다음 번에 그만큼 이어서 하고, 두 번 돌아도 같은 결과(멱등). 이미 지운 것은 좌표가 없어 건너뜀.
//  3. rj_guard 의 하루 세기 문서(<이름>_<한국날짜> — sms_inq·ai·ai_err·geo_<uid>) 중 30일 지난 것 → 모두 삭제
//     (rj-v17 보완2 · 사장님 결정 12-08: 세기는 그날 상한에만 쓰고 지난 날 것을 읽는 코드가 없음.
//      geo_ 만 골라 지우면 다른 세기가 앞 400개를 막아 멈추는 꼴(코드탭 발견) → 전부 지우고, 지운 만큼 다음 쪽을 다시 받음)
//  rj_geo_consent(동의 이력)는 지우지 않는다.
//
//  보안: Vercel 이 예약 작업을 부를 때 Authorization: Bearer <CRON_SECRET> 을 보낸다(Vercel 공식 문서
//   「Securing cron jobs」). 환경변수 CRON_SECRET 이 없거나 다르면 401 — 아무것도 지우지 않는다.
//  ★ 키 값은 응답·로그에 넣지 않는다. 결과는 개수만.
// ═══════════════════════════════════════════════════════════

import { commit, runRange, getDoc, str, DB, LOG_COL, KEEP_DAYS } from '../lib/rj-geolog.js';
import { GUARD_COL } from '../lib/rj-guard.js';

const CURSOR = GUARD_COL + '/geo_purge';   // { orderCut: 지난번 기준(ISO) } — 서버 전용 컬렉션

const DAY = 24 * 3600 * 1000;
const COORDS = ['fromLat', 'fromLon', 'toLat', 'toLon'];

async function purgeLogs(cutIso) {
  let n = 0;
  for (let round = 0; round < 5; round++) {          // 한 번에 최대 400 × 5 = 2,000
    const docs = await runRange(LOG_COL, 'at', null, cutIso, 'ts', 400);
    if (!docs.length) break;
    for (let i = 0; i < docs.length; i += 400) {
      const r = await commit(docs.slice(i, i + 400).map(d => ({ delete: d.name })));
      if (!r.ok) { console.error('[rj-geo-purge] 기록 삭제 실패', r.status); return n; }
    }
    n += docs.length;
    if (docs.length < 400) break;
  }
  return n;
}

/* rj-v17 보완: 한 범위에 400건이 넘어도 「마지막으로 본 값」 부터 이어서 끝까지 본다(코드탭 제안 ①).
   이어 볼 때 그 값과 같은 문서를 다시 받지만, 이미 좌표가 없어 건너뛴다. 한 번에 최대 10쪽(4,000건) — 넘으면 기준을 옮기지 않고 다음 날 이어서. */
/* rj_guard 의 하루 세기 문서 = day 칸이 있는 문서 전부(lib/rj-guard.js dailyCount 가 <이름>_<한국날짜> 로 만들고 day 칸을 씀).
   기준 문서 geo_purge 는 day 칸이 없어 안 잡힌다. 지운 만큼 다음 쪽을 다시 받는다(지운 것은 다시 안 나옴 — 이어 보기 필요 없음).
   한 번에 최대 10쪽(4,000개) — 남으면 다음 날 이어서. */
async function purgeGuardCounters(beforeDay) {
  let n = 0;
  for (let page = 0; page < 10; page++) {
    const docs = await runRange(GUARD_COL, 'day', null, beforeDay, 'str', 400);
    if (!docs.length) break;
    const r = await commit(docs.map(d => ({ delete: d.name })));
    if (!r.ok) { console.error('[rj-geo-purge] 세기 삭제 실패', r.status); break; }
    n += docs.length;
    if (docs.length < 400) break;
  }
  return n;
}

async function purgeOrderCoords(collectionId, cutIso, loIso) {
  let n = 0, full = false;
  for (const field of ['doneAt', 'canceledAt']) {
   let from = loIso;
   for (let page = 0; ; page++) {
    if (page >= 10) { full = true; break; }
    const docs = await runRange(collectionId, field, from, cutIso, 'str', 400);
    const todo = docs.filter(d => d.fields && COORDS.some(k => k in d.fields));
    for (let i = 0; i < todo.length; i += 200) {
      const r = await commit(todo.slice(i, i + 200).map(d => ({
        update: { name: d.name, fields: {} },
        updateMask: { fieldPaths: COORDS },            // 마스크에 있고 fields 에 없는 칸 = 삭제
        currentDocument: { exists: true },
        updateTransforms: [{ fieldPath: 'coordPurgedAt', setToServerValue: 'REQUEST_TIME' }]
      })));
      if (!r.ok) { console.error('[rj-geo-purge] 좌표 삭제 실패', collectionId, r.status); return { n, done: false }; }
    }
    n += todo.length;
    if (docs.length < 400) break;
    const last = docs[docs.length - 1].fields[field];
    const next = last && last.stringValue;
    if (!next || next === from) { full = true; break; }   // 같은 값이 400건 넘게 — 이어 갈 수 없음, 기준 그대로
    from = next;
   }
  }
  return { n, done: !full };
}

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET || '';
  const auth = (req.headers && req.headers.authorization) || '';
  if (!secret || auth !== 'Bearer ' + secret) return res.status(401).json({ ok: false });

  try {
    const now = Date.now();
    const cut = new Date(now - KEEP_DAYS * DAY).toISOString();
    const cur = await getDoc(CURSOR);
    const lo = str(cur, 'orderCut') || '2026-01-01T00:00:00.000Z';
    const logs = await purgeLogs(cut);
    const counters = await purgeGuardCounters(new Date(now - 30 * DAY + 9 * 3600 * 1000).toISOString().slice(0, 10));
    const o1 = await purgeOrderCoords('orders', cut, lo);
    const o2 = await purgeOrderCoords('test_orders', cut, lo);
    if (o1.done && o2.done) {                        // 둘 다 끝났을 때만 기준을 옮긴다
      await commit([{ update: { name: `${DB}/documents/${CURSOR}`, fields: { orderCut: { stringValue: cut } } },
                      updateMask: { fieldPaths: ['orderCut'] } }]);
    }
    console.log('[rj-geo-purge] 기준', cut.slice(0, 10), '확인자료 삭제', logs, '주문 좌표 삭제', o1.n, '시험 주문', o2.n, '세기 삭제', counters);
    return res.status(200).json({ ok: true, cut: cut.slice(0, 10), logs, orders: o1.n, testOrders: o2.n, counters });
  } catch (e) {
    console.error('[rj-geo-purge] 오류', e && e.message);
    return res.status(500).json({ ok: false });
  }
}
