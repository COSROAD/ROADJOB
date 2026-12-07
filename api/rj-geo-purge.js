// ═══════════════════════════════════════════════════════════
//  ROADJOB 위치 기록 정리 (rj-v17) — Vercel 예약 작업(cron) 하루 1번
//
//  1. rj_geo_log(확인자료) 중 at 이 183일(6개월)보다 오래된 것 → 문서 삭제
//  2. 주문(orders · test_orders) 중 완료(doneAt)·취소(canceledAt) 뒤 183일이 지난 것 → 좌표 4개만 삭제
//     (fromLat·fromLon·toLat·toLon) · 주소·이름·요금 등은 남김 · coordPurgedAt 표시
//     — 범위: [지난번 기준, 이번 기준). 지난번 기준은 rj_guard/geo_purge 에 남긴다(처음이면 2026-01-01부터).
//       예약 작업이 며칠 빠져도 다음 번에 그만큼 이어서 하고, 두 번 돌아도 같은 결과(멱등). 이미 지운 것은 좌표가 없어 건너뜀.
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

async function purgeOrderCoords(collectionId, cutIso, loIso) {
  let n = 0, full = false;
  for (const field of ['doneAt', 'canceledAt']) {
    const docs = await runRange(collectionId, field, loIso, cutIso, 'str', 400);
    if (docs.length >= 400) full = true;            // 다 못 했음 — 기준을 옮기지 않는다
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
    const o1 = await purgeOrderCoords('orders', cut, lo);
    const o2 = await purgeOrderCoords('test_orders', cut, lo);
    if (o1.done && o2.done) {                        // 둘 다 끝났을 때만 기준을 옮긴다
      await commit([{ update: { name: `${DB}/documents/${CURSOR}`, fields: { orderCut: { stringValue: cut } } },
                      updateMask: { fieldPaths: ['orderCut'] } }]);
    }
    console.log('[rj-geo-purge] 기준', cut.slice(0, 10), '확인자료 삭제', logs, '주문 좌표 삭제', o1.n, '시험 주문', o2.n);
    return res.status(200).json({ ok: true, cut: cut.slice(0, 10), logs, orders: o1.n, testOrders: o2.n });
  } catch (e) {
    console.error('[rj-geo-purge] 오류', e && e.message);
    return res.status(500).json({ ok: false });
  }
}
