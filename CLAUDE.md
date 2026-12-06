# CLAUDE.md — ROADJOB(로드잡) 작업 규칙

> **시작 전 `WORK_PRINCIPLES.md`를 먼저 읽는다.** (프리존 님이 정한 원칙 원본 — 수정 금지)
> 이 파일은 그 원칙 위에 얹는 **로드잡 저장소 전용 규칙**이다.

---

## 1. 프로젝트 개요

| 항목 | 내용 |
|---|---|
| 저장소 | `COSROAD/ROADJOB` (GitHub · **공개** · 대문자) |
| 도메인 | `roadjob.co.kr` (CNAME) |
| 현 배포 | **GitHub Pages** — 전용 Vercel 프로젝트로 이사 예정 |
| 서비스 | 기사 **구인·구직** + 소형화물 일감 매칭 (COSROAD 패밀리) |
| 스택 | 정적 HTML 단일 파일(`index.html`) + Firebase(Auth 전화인증 / Firestore / Storage) |

주요 파일
- `index.html` — 기사 앱 본체(가입·프로필·공고·지원). 실질적으로 전부 여기 있다.
- `admin.html` — 관리자 화면
- `company.html` · `order.html` — 안내/리다이렉트용 경량 페이지
- `sw.js` — PWA 설치 조건 충족용 서비스워커. **캐시 없음**(항상 네트워크 최신)
- `manifest.json` · `favicon.ico` · `icon-*.png` · `og-roadjob.png` · `logo-*.png` — 배포에 실제로 쓰이는 자산
- `version.json` — 앱 버전(아래 3번)

**저장소 안의 이미지는 전부 사이트가 실제로 쓰는 배포 파일이다.** 디자인 원본은 이 저장소 밖에 있으므로, `.gitignore`에 이미지 패턴을 넣지 않는다.

⚠ 작업은 `D:\projects\roadjob-repo` 에서만. `D:\projects\roadjob\`(옛 복사본·디자인 원본)과 `D:\projects\cosroad\` 는 접근·수정하지 않는다.

---

## 2. 절대규칙

1. **서버 비밀키는 Vercel 환경변수에만.** 문자 발송(알리고 등)·외부 API 키를 코드나 커밋에 남기지 않는다. 화면에 표시하거나 되묻지도 않는다.
2. **단, `index.html`의 Firebase 웹 설정(`apiKey` 포함)은 원래 공개되는 값이라 코드에 있는 것이 정상이다.**
   유출로 오인해 제거·환경변수 이동·마스킹하지 말 것. 보안은 **Firebase 콘솔의 보안 규칙**(Firestore/Storage Rules)으로 건다.
3. **지시문에 명시된 것 외의 코드는 쓰지 않는다.** 요청하지 않은 리팩터링·기능 추가 금지.
4. **삭제는 확인 모달을 경유한다.** 사용자 데이터·업로드 파일을 지우는 동작은 반드시 확인 단계를 거친다.
5. **`index.html`을 변경하면 `APP_VERSION` +1 과 `version.json`의 `version` +1 을 같이 올린다.** (두 값은 항상 같아야 한다)
   `index.html`을 건드리지 않는 변경(다른 파일만)이면 버전은 그대로 둔다.
6. **`main` 직접 커밋, 커밋 = push 가 기본.**
   단 **api · 결제 · 보안 · 인증** 관련 변경은 **push 전에 확인**받는다.

---

## 3. 버전 체계 (캐시 무효화)

`index.html` 상단 classic `<script>` 초입에 버전 확인 코드가 있다.

- 배포 시: `index.html`의 `const APP_VERSION = N;` 을 +1 → `version.json`의 `{"version": N}` 도 같은 숫자로.
- 동작: 로드 시 `version.json?t=<시각>` 을 `no-store` 로 읽어, 서버 값이 코드 값보다 크면 `sessionStorage` 플래그를 세우고 **한 번만** 새로고침한다. (무한 새로고침 방지 장치)
- 실패는 전부 무시(`catch`) — 파일이 없거나 네트워크가 끊겨도 앱 동작에 영향 없음.
- `sw.js`는 캐시를 쓰지 않으므로 서비스워커와 충돌하지 않는다.

**push 전 검증 항목**: `APP_VERSION` == `version.json`의 `version`.

---

## 4. 검증 3원칙

`WORK_PRINCIPLES.md` 하단 「검증 3원칙(2026-07-23)」을 그대로 따른다.

- **A. 외부 명세 대조** — 외부 API(티맵·카카오·CODEF·알리고 등) 호출 코드는 공식 문서와 **항목 단위 대조표**(URL·필수 파라미터·값 형식)를 만든 뒤 작성. 대조 없이 쓴 호출은 커밋하지 않는다.
- **B. 스텁 테스트** — 저장하는 코드는 가짜 실행으로 **실제 저장되는 값**을 출력해 확인한 결과를 남긴다. "될 것이다"는 인정 안 됨. fallback이 있으면 "언제 낙하하는지"를 적는다.
- **C. 오류는 원문 로그 먼저** — 오류 원문(서버 로그·응답 본문)을 확보한 뒤 수정. 로그가 없으면 **로그를 심는 것이 1차 수정**이다.

---

## 5. 함정 목록 (밟으면 크게 다침)

### ① Firebase 프로젝트 ID `roadcrew-1e9cd` 는 절대 바꾸지 않는다
초기 서비스명(**로드크루**) 시절의 잔재라 이름이 어긋나 보이지만, **기존 데이터가 전부 이 프로젝트에 들어 있다.**
`projectId` · `authDomain` · `storageBucket` · `appId` 를 "정리" 목적으로 바꾸면 **기존 회원·공고·업로드가 전부 유실**된다. 이름 불일치는 정상이며 그대로 둔다.

### ② Firebase Storage 새 업로드 경로 = 콘솔 규칙도 같이 추가
코드에서 새 Storage 경로에 업로드하면, **Firebase 콘솔의 Storage 보안 규칙에도 그 경로를 추가**해야 한다. 코드만 고치면 **403(권한 없음)** 이 난다.
현재 쓰는 경로: `license_review/<uid>.jpg` (면허증 검수용).
새 경로를 만들면 → 규칙 추가가 필요하다는 사실을 **작업 보고에 반드시 적는다.**

### ③ 도우미 챗 문답표는 `index.html`의 `HELP_QA` 배열 하나뿐이다
위치: `index.html` — `function boot()` 바로 위, 주석 「로드잡 도우미 챗 '로디'」 블록 안.
사용자 기능을 추가·변경했는데 이 표를 안 고치면 **챗이 없는 기능을 안내하거나, 새 기능을 모른다고 답한다.** 9절 규칙을 반드시 지킨다.
같은 블록에서 함께 봐야 하는 것: 인사말 아래 **예시 칩**(`openHelperChat`의 `samples`) — 칩 문구는 **키워드 매칭으로 정확히 1건**에 걸려야 한다. 2건 이상 걸리면 눌렀을 때 답 대신 선택지가 또 나온다.

### ④ 알리고 문자는 **코스로드 중계를 거쳐서만** 나간다 — 직접 호출 금지 (rj-v9, 12-06)
알리고는 등록된 고정 IP 에서 온 요청만 발송한다. 알리고 등록 IP 는 **가비아 중계 서버(코스로드, relay.cosroad.com = 1.201.109.4)** 다.
Vercel 에서 `apis.aligo.in` 을 직접 부르면 Vercel IP 가 무엇이든 `-101` 인증오류-IP 로 막힌다(12-06 실측 13.125.158.69).

- 알리고를 부르는 코드는 **`lib/rj-relay.js` 의 `relaySms()` 하나로만** 보낸다(지금: send-sms 1곳 · rc-notify 2곳). `apis.aligo.in` 직접 호출을 새로 만들지 않는다.
- 중계 약속: 깃허브_업로드용 `로드잡_중계사용안내_87A.md`. 요약 —
  `POST {RELAY_URL}/a/sms` · 머리말 `X-Relay-Token` · 몸통은 종전 알리고 form 그대로 · 응답은 알리고 응답 그대로.
  허용: 알리고 아이디 `freezon` · 발신번호(사장님 번호) 만. 그 밖은 403. 로드잡 몫 상한 1분 120 · 1시간 1,200(429).
- ★ **재시도 0** — 문자는 두 번 보내면 두 번 간다. 504 여도 이미 갔을 수 있다. 자동 재시도·되풀이 금지, 실패는 기록하고 사람이 다시.
- 환경변수: `RELAY_URL` · `RELAY_TOKEN` (값은 코드·로그·보고에 적지 않는다).
- 알림톡을 쓰려면 사장님이 중계 서버 허용 목록에 템플릿 코드를 추가해야 한다(지금 NONE).
- 옛 방식(Vercel 발신 IP 를 알리고에 등록)은 폐기 — 예전 등록 목록 43.201.208.226 · 15.164.80.56 · 13.209.67.0/24 · 15.164.208.0/24 는 더 이상 쓰지 않는다.

---

## 6. 서버 API

서버 API는 **이 저장소의 `api/`** → **로드잡 전용 Vercel(`roadjob.vercel.app`)로 배포됨.** 코스로드 의존은 **알리고 문자 중계(relay.cosroad.com) 하나뿐** — 5절 ④.

- `api/rc-quick.js` — 티맵: 주소 검색 · 거리 계산 · 역지오코딩. rj-v13: 출처 로드잡 3개 주소만(`lib/rj-guard.js` openGate, 그 밖 403) · 경로 최적화(유료)는 `OPTIMIZE_ON = false` 로 막음(로드잡 앱 안 씀, 코스로드는 자기 서버)
- `api/rc-notify.js` — 알리고 SMS: 채용 알림(applications) · 퀵 주문 알림(orders)
- `api/send-sms.js` — **도우미 챗 문의 알림 전용**(rj-v8: 받는 번호 = `RJ_OWNER_PHONE` 서버 고정 · 본문 서버 생성 · 하루 50건, `lib/rj-guard.js`)
- `api/helper-chat.js` — 로디 AI(Anthropic Messages API, `claude-haiku-4-5`). 문답표에 없는 질문만 부른다. 하루 300회(`lib/rj-guard.js`)
  - ★ **Anthropic API 크레딧에 의존한다.** `ANTHROPIC_API_KEY` 가 만들어진 **조직(Organization)의 Console 크레딧**이 0 이면 모든 AI 답변이 실패한다(응답 400 `credit balance is too low`). 08-17 연결 뒤 12-06 까지 이 상태였는데 실패가 가려져 아무도 몰랐다.
  - 크레딧은 **조직마다 따로**이고, claude.ai 요금제의 사용 크레딧과도 **별개**다. 키를 바꾸거나 충전할 때 「그 키의 조직」 인지 확인한다. Console Billing 의 자동 충전(auto-reload)을 켜 두기를 권한다.
  - rj-v10: 오류 종류(kind: credit·auth·rate·overloaded·no_key·bad_response·empty·network)를 로그에 남기고, **하루 첫 오류 때 사장님 폰에 문자 1통**(`rj_guard` `ai_err_<한국날짜>` 로 셈), 화면은 「지금은 AI 답변을 잠시 쓸 수 없어요」 로 「문답 없음」 과 구분한다. 성공은 로그 `[helper-chat] AI 답변 ok` 한 줄.
- `index.html`이 부르는 주소 6곳: `https://roadjob.vercel.app/api/rc-quick` ×3, `.../api/rc-notify` ×1, `.../api/send-sms` ×1, `.../api/helper-chat` ×1

**상대경로(`/api/…`)가 아니라 절대주소를 쓰는 이유**: `roadjob.co.kr` 은 아직 **GitHub Pages**가 서빙한다(Pages에는 `/api`가 없고 POST는 405). 절대주소라 Pages에서 서빙되는 지금도, 도메인을 Vercel로 옮긴 뒤에도 똑같이 동작한다. 도메인 이사 후 상대경로로 바꾸고 싶으면 그때 별도로 정한다.

배포 설정: `vercel.json` — 서울 리전 `icn1`, `maxDuration` 15초 (코스로드와 동일).
`package.json`은 **일부러 두지 않는다** — 코스로드도 없이 ESM(`export default`) `.js`가 Vercel 자동 인식으로 돌고 있어, 조건을 똑같이 맞춘 것이다.

필요한 Vercel 환경변수(값은 콘솔에만): `RC_TMAP_KEY`(또는 `TMAP_KEY`) / `ALIGO_KEY` · `ALIGO_USER_ID` · `ALIGO_SENDER` / `RC_SA_EMAIL` · `RC_SA_KEY` / `RJ_OWNER_PHONE` / `RELAY_URL` · `RELAY_TOKEN` / `ANTHROPIC_API_KEY`
환경변수를 바꾸면 **Redeploy 해야** 반영된다.

**배포 뒤 점검 (돈 나가는 외부 서비스는 가짜 실행만으로 끝내지 않는다 — 12-06 교훈)**
- [ ] 문자: 로디 「문의 보내기」 1건 → 사장님 폰 도착 · Vercel 로그에 `[relay] … 상태` 줄 없음
- [ ] **AI: 로디에 문답표 밖 질문 1건 → 화면에 「AI 답변이에요」 캡션 · Vercel 로그에 `[helper-chat] AI 답변 ok`**
- [ ] 결과를 보고문에 적는다. 못 했으면 「미확인」 으로 적고 다음작업 메모의 맨 위 할 일로 올린다

**API 변경은 절대규칙 6에 따라 push 전 확인 대상이다.**

---

## 7. 커밋 규칙

- 대상: `main` 직접. 커밋하면 곧바로 push(위 예외 제외).
- 메시지 본문에 **무엇을 · 왜 · 검증 결과**를 적는다. (코스로드와 동일한 방식)

```
제목 — 한 줄 요약 (rj-vN)

무엇을: ...
왜: ...
검증: 문법 검사 / 기존 화면 영향 / 실제 동작 확인 결과
```

---

## 8. push 전 체크리스트

1. [ ] `WORK_PRINCIPLES.md` 를 폈는가
2. [ ] 뺄지·넣을지·방식을 혼자 정하지 않고 물어봤는가
3. [ ] `</html>` 로 끝나는가 · `<script>` 짝이 맞는가 · `node --check` 통과(classic/module 각각)
4. [ ] 셀렉터 중복(@media 밖) · 없는 CSS 변수 · 끊어진 호출 · 함수/전역 중복 정의
5. [ ] `APP_VERSION` == `version.json` 의 `version`
6. [ ] 연결점 확인 — 같은 이름·부르는 곳·다른 화면(기사↔업체)·지운 주소
7. [ ] Storage 새 경로면 콘솔 규칙 추가 안내를 보고에 넣었는가 (함정 ②)
8. [ ] **사용자 기능을 건드렸으면 `HELP_QA` 문답표도 고쳤는가 (9절 · 함정 ③)**
9. [ ] push 후 fresh clone 으로 재검사
10. [ ] api(문자·AI·티맵)를 건드렸으면 6절 「배포 뒤 점검」 을 실제로 했는가 — AI 는 실제 답변 1건(로그 `AI 답변 ok`)까지

---

## 9. 도우미 챗 문답표 갱신 규칙

> **사용자 기능을 추가·변경·삭제하면, 같은 커밋에서 도우미 챗 문답표(`HELP_QA`)도 함께 갱신한다.**

마스코트 이름은 **'로디' 로 확정**(2026-08-12). 화면 표기는 **`로드잡 도우미 로디`** — 도입 당시 '임시'로 두었던 것을 사장님이 확정하셨다. 다시 바꿀 일이 생기면 `index.html` 의 `로디` 5곳(주석 2 · `aria-label` 1 · 챗 제목 1 · 인사말 1)을 함께 고친다.

문답표는 사용자가 이 앱을 이해하는 유일한 안내문이다. 기능만 바꾸고 표를 두면 챗이 **틀린 안내**를 하게 되므로, 기능 변경과 표 갱신은 한 몸으로 본다.

- 위치: `index.html` 의 `HELP_QA` 배열 (함정 ③ 참조)
- 항목 형식: `{role:'driver'|'company'|'all', keys:[검색어…], t:'제목', a:'답변'}`
- `role` — 기사 화면만이면 `driver`, 업체 화면만이면 `company`, 양쪽 공통이면 `all`
- `keys` — 사용자가 실제로 칠 법한 말로. **같은 role 안에서 다른 항목과 겹치지 않게** (겹치면 답 대신 선택지가 뜬다)
- `a` — 화면에 보이는 **버튼 이름 그대로** 쓰고, 줄바꿈은 `\n`. 번호(1. 2. 3.)로 순서를 적는다
- 기능을 **없앴으면 항목도 지운다** — 없는 버튼을 안내하는 것이 가장 나쁘다
- 표를 고쳤으면 커밋 메시지에 **어떤 항목을 넣고/고치고/뺐는지** 적는다

챗 답변은 **키워드 매칭**이라 비용이 0이다. 나중에 Claude API로 바꾸려면 `helperAnswer()` 한 함수만 갈면 되도록 되어 있다.

문의는 Firestore 컬렉션 **`rj_inquiries`** 에 쌓이고(코스로드 `inquiries` 와 분리), 문자 알림은 `api/send-sms.js` 를 거쳐 나간다. 기기당 하루 5건 제한, 테스트 버전(`?org=..._test`)은 문자를 보내지 않는다.
