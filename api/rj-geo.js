// ═══════════════════════════════════════════════════════════
//  ROADJOB 위치 기록 (rj-v17) — 확인자료 · 동의 기록 · 주문 출발지 출처
//
//  앱이 부르는 곳(로그인한 사용자만 — Firebase ID 토큰을 서버가 확인)
//   act 'recv'    위치를 받았을 때      svc 'near'(기사 가까운 일감) · 'pickup'(업체 내 위치)   → rj_geo_log kind recv
//   act 'consent' 위치 동의를 켜고 끌 때  role 'driver'|'company' · on true|false            → rj_geo_consent + 프로필 agreeGeo·agreeGeoAt
//   act 'src'     업체가 「내 위치」 출발지로 주문했을 때  orderId                             → orders/{id}.fromSrc = 'myloc' · fromPath(취득경로)
//   act 'provide' 기사가 그 주문을 수락(배차)했을 때  orderId                                  → rj_geo_log kind provide (주문마다 한 번)
//
//  ★ 좌표는 받지도 남기지도 않는다. 기록은 서버 시각(초 아래까지) · uid · 취득경로(User-Agent) · 서비스 · 제공받는 자.
//  ★ 출처는 로드잡 3개 주소만(lib/rj-guard.js openGate). 진짜 문지기는 로그인 토큰 확인.
//  ★ 기록 실패는 앱 동작을 막지 않는다(앱은 결과를 기다리지 않음) — 서버 로그에 「[rj-geo] … 실패」 만 남긴다.
// ═══════════════════════════════════════════════════════════

import { openGate, dailyHit } from '../lib/rj-guard.js';
import { verifyUid, geoPath, geoPathLabel, addLog, setProfileGeo, getDoc, str, commit, DB, SVC, LOG_COL, CONSENT_COL, GEO_PER_DAY } from '../lib/rj-geolog.js';

export default async function handler(req, res) {
  if (openGate(req, res)) return;

  try {
    const { idToken, act, svc, role, on, orderId, test } = req.body || {};
    const col = function(name){ return test ? 'test_' + name : name; };
    const uid = await verifyUid(idToken);
    if (!uid) return res.status(401).json({ ok: false, message: '로그인이 필요합니다.' });
    /* rj-v17 보완: 기록 남발 막기 — uid 당 하루 상한(rj_guard geo_<uid>_<한국날짜>). 세기 실패도 막힘(닫힌 채 실패) */
    if (!(await dailyHit('geo_' + uid, GEO_PER_DAY))) {
      console.error('[rj-geo] 하루 상한', act);
      return res.status(429).json({ ok: false, message: '오늘 기록 한도를 넘었습니다.' });
    }
    const p = geoPath(req.headers && req.headers['user-agent']);
    const T = !!test;

    if (act === 'recv') {
      if (svc !== 'near' && svc !== 'pickup') return res.status(400).json({ ok: false, message: '알 수 없는 서비스' });
      const r = await addLog(LOG_COL, {
        kind: 'recv', uid, role: svc === 'near' ? 'driver' : 'company',
        path: p.path, pathLabel: p.pathLabel, svc, svcLabel: SVC[svc], to: '', test: T
      });
      return res.status(200).json({ ok: r.ok });
    }

    if (act === 'consent') {
      if (role !== 'driver' && role !== 'company') return res.status(400).json({ ok: false, message: '알 수 없는 역할' });
      const r = await addLog(CONSENT_COL, { uid, role, on: !!on, path: p.path, test: T });
      const prof = await setProfileGeo(col(role === 'driver' ? 'drivers' : 'companies'), uid, !!on).catch(function(){ return false; });
      return res.status(200).json({ ok: r.ok, profile: prof });
    }

    if (act === 'src' || act === 'provide') {
      if (!orderId || !/^[A-Za-z0-9_-]{1,64}$/.test(String(orderId))) return res.status(400).json({ ok: false, message: '주문 번호 없음' });
      const oPath = col('orders') + '/' + orderId;
      const o = await getDoc(oPath);
      if (!o) return res.status(404).json({ ok: false, message: '주문을 찾을 수 없습니다.' });

      if (act === 'src') {
        if (str(o, 'customerId') !== uid) return res.status(403).json({ ok: false, message: '권한이 없습니다.' });
        const r = await commit([{
          update: { name: `${DB}/documents/${oPath}`, fields: { fromSrc: { stringValue: 'myloc' }, fromPath: { stringValue: p.path } } },
          updateMask: { fieldPaths: ['fromSrc', 'fromPath'] },
          currentDocument: { exists: true }
        }]);
        if (!r.ok) console.error('[rj-geo] 출처 표시 실패', r.status);
        return res.status(200).json({ ok: r.ok });
      }

      /* provide — 배차된 기사 본인만, 그리고 출발지가 「내 위치」 였던 주문만 */
      if (str(o, 'driverId') !== uid) return res.status(403).json({ ok: false, message: '권한이 없습니다.' });
      if (str(o, 'fromSrc') !== 'myloc') return res.status(200).json({ ok: true, skipped: true });
      const r = await addLog(LOG_COL, {
        kind: 'provide', uid: str(o, 'customerId'), role: 'company',
        path: str(o, 'fromPath'), pathLabel: geoPathLabel(str(o, 'fromPath')), svc: 'dispatch', svcLabel: SVC.dispatch,
        to: uid, toRole: 'driver', orderId: String(orderId), test: T
      }, 'prov_' + (T ? 'test_' : '') + orderId);
      return res.status(200).json({ ok: r.ok });
    }

    return res.status(400).json({ ok: false, message: '알 수 없는 요청' });
  } catch (e) {
    console.error('[rj-geo] 오류', e && e.message);
    return res.status(500).json({ ok: false, message: '서버 오류' });
  }
}
