# 하루 Google 연결(Gmail·캘린더) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gmail 알림(인증번호 복사·나에게 온 첨부 저장·기본 탭 메일), 캘린더 알림(회의·마감·할 일), 말로 일정 저장·묻기를 하루에 붙인다.

**Architecture:** `app/src/main/google/`에 OAuth(loopback+PKCE), 토큰 저장소(safeStorage 주입), `GoogleClient`(fetch 주입, 401 갱신), Gmail·캘린더 모듈, 두 감시기(타이머·시계 주입), 날짜 규칙을 둔다. 오케스트레이터는 새 의도 3개와 `google:<n>` 클릭을 `deps.google`/`deps.googleAction`에 넘긴다. index.ts가 트레이·타이머·저장소를 잇는다.

**Tech Stack:** Electron 44 main(Node `fetch`, `http`, `crypto`, `safeStorage`, `shell`), TypeScript, vitest. 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-05-haru-google-design.md`

**실행 방식:** Native(이 세션이 직접 TDD로 구현, 마지막에 전체 검토). 브랜치 `feat/google`.

## Global Constraints

- 네트워크·OS 호출(fetch, http 서버, 파일, safeStorage, openExternal, showItemInFolder, clipboard, 시계, 타이머)은 모두 주입한다. 단위 테스트는 가짜만 쓴다.
- scope: `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/calendar.events`.
- 파일: `%APPDATA%\Haru\google-client.json`(사용자가 둠), `%APPDATA%\Haru\google-token.bin`(DPAPI 암호화 refresh token). 둘 다 커밋하지 않고 `.gitignore`에 적는다.
- Gmail 확인 20초, 캘린더 읽기 5분, 알림 확인 30초, 알림 `holdMs: HOLD_MS`, 모두 `notifyWhenFree`.
- 새 AI 도구(`addEvent`, `showSchedule`, `showMail`)의 속성은 모두 필수: 선택 속성 합계 18개 그대로.
- AI·`history.jsonl`에 메일·일정 내용(제목·보낸 이·본문·날짜 값)을 보내거나 남기지 않는다.
- 첨부는 저장하고 `showItemInFolder`만. 실행 금지. 25MB 한도.
- 커밋 메시지: 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: `app/`에서 `npm test`, `npm run typecheck`, `npx electron-vite build`.

## Review Focus

1. 재시작·첫 연결에서 안 읽은 메일이 쏟아짐 → 첫 연결은 무알림, 재시작은 새 것만, 3통 넘으면 묶음 (Task 5 테스트).
2. 노트북이 잠들었다 깨면 지난 회의 알림이 몰려 뜸 → 창(window) 밖이면 건너뜀 (Task 6 `dueReminders` 테스트).
3. 첨부 이름 `..\..\evil.exe`, `CON.txt`, 같은 이름 둘 → 다운로드 폴더 안, 덮어쓰기 없음 (Task 4 테스트).
4. refresh token이 무효(`invalid_grant`, 비밀번호 변경·7일 만료) → 알림 한 번, 확인 멈춤, 반복 알림 없음 (Task 2 테스트).
5. "3시 치과"(오전/오후 없음), 지난 시각, "31일"이 없는 달 → 확인 카드에 보이는 값이 상식적 (Task 7 테스트).

---

### Task 1: OAuth와 토큰 저장소

**Files:**
- Create: `src/main/google/oauth.ts`, `src/main/google/tokenStore.ts`
- Test: `tests/google/oauth.test.ts`, `tests/google/tokenStore.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ClientInfo = { clientId: string; clientSecret: string }
  export const SCOPES: string[]
  export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
  export function parseClientFile(text: string): ClientInfo | null // {installed:{client_id,client_secret}}
  export function pkcePair(random?: (n: number) => Buffer): { verifier: string; challenge: string }
  export function authUrl(c: ClientInfo, redirectUri: string, challenge: string, state: string): string
  export type Tokens = { accessToken: string; expiresAt: number; refreshToken?: string }
  export function exchangeCode(f: Fetch, c: ClientInfo, code: string, verifier: string, redirectUri: string, now: number): Promise<Tokens>
  export function refreshAccess(f: Fetch, c: ClientInfo, refreshToken: string, now: number): Promise<Tokens> // throws GoogleAuthError('invalid_grant') on 400 invalid_grant
  export function revokeToken(f: Fetch, token: string): Promise<void> // never throws
  export class GoogleAuthError extends Error { constructor(readonly code: string) }
  /** Loopback: listens on 127.0.0.1:0, resolves the code when state matches, rejects 'timeout' after ms. */
  export function waitForCode(listen: Listen, state: string, ms: number): { redirectUri: Promise<string>; code: Promise<string>; cancel(): void }
  export type Listen = (handler: (url: URL, reply: (status: number, html: string) => void) => void) => Promise<{ port: number; close(): void }>
  // tokenStore.ts
  export type Crypt = { available(): boolean; encrypt(s: string): Buffer; decrypt(b: Buffer): string }
  export type FileIo = { read(p: string): Buffer | null; write(p: string, b: Buffer): void; remove(p: string): void }
  export class TokenStore { constructor(file: string, crypt: Crypt, io: FileIo); load(): string | null; save(refresh: string): boolean; clear(): void }
  ```

- [ ] **Step 1: 실패하는 테스트 작성**
  - `parseClientFile`: 데스크톱 JSON → `{clientId, clientSecret}`; `{web:…}`·깨진 JSON·빈 값 → null.
  - `pkcePair`: verifier 43~128자 base64url, challenge = base64url(sha256(verifier)).
  - `authUrl`: `accounts.google.com/o/oauth2/v2/auth`, `response_type=code`, `scope`=두 scope 공백 결합, `code_challenge_method=S256`, `access_type=offline`, `prompt=consent`, `state`, `redirect_uri`.
  - `exchangeCode`: POST `https://oauth2.googleapis.com/token`, form 본문에 `grant_type=authorization_code`·`code_verifier`·`client_secret`; `expires_in 3599` → `expiresAt = now + 3599_000`.
  - `refreshAccess`: 400 `{"error":"invalid_grant"}` → `GoogleAuthError` code `invalid_grant`; 500 → 일반 Error.
  - `waitForCode`: 가짜 listen으로 `?state=x&code=c` → code `c`, 브라우저 답 200 "하루에 연결했어요"; `state` 다름 → 400, code 대기 계속; `?error=access_denied` → reject `denied`; 가짜 타이머로 시간 초과 → reject `timeout`, close 호출.
  - `TokenStore`: available false → save false·파일 안 씀; 저장 후 load 왕복; decrypt 예외 → load null; clear → remove.
- [ ] **Step 2: `npx vitest run tests/google` → FAIL (모듈 없음)**
- [ ] **Step 3: 구현.** `crypto.createHash('sha256')`, `URLSearchParams`. `waitForCode`의 기본 listen은 index.ts에서 `http.createServer().listen(0,'127.0.0.1')`로 만든다(이 파일은 `Listen`만 받음). 타이머는 `setTimeout` 대신 인자로 받은 `schedule?`를 써도 된다.
- [ ] **Step 4: `npx vitest run tests/google` → PASS**
- [ ] **Step 5: Commit** `feat(google): oauth loopback flow and encrypted token store`

### Task 2: GoogleClient (연결 상태·401 갱신)

**Files:**
- Create: `src/main/google/client.ts`
- Test: `tests/google/client.test.ts`

**Interfaces:**
- Consumes: Task 1 `refreshAccess`, `GoogleAuthError`, `TokenStore`, `Fetch`, `ClientInfo`.
- Produces:
  ```ts
  export type GoogleState = 'disconnected' | 'connected' | 'expired'
  export class GoogleClient {
    constructor(deps: { fetch: Fetch; client: () => ClientInfo | null; store: Pick<TokenStore,'load'|'save'|'clear'>; now: () => number; onExpired: () => void })
    get state(): GoogleState                 // connected iff a refresh token is loaded and not expired
    connected(tokens: Tokens): void          // after exchangeCode: save refresh, keep access
    disconnect(): Promise<void>              // revoke (best effort) + clear
    get<T>(url: string): Promise<T>          // throws NotConnectedError when not connected
    post<T>(url: string, body: unknown): Promise<T>
  }
  export class NotConnectedError extends Error {}
  ```
  첨부도 JSON(`{ data }`, base64url)으로 오므로 바이트용 메서드는 없다.

- [ ] **Step 1: 테스트.** access 없음 → refresh 후 Bearer로 GET; 만료 60초 전이면 미리 갱신; 401 → 한 번 갱신 후 재시도, 두 번째 401은 throw; refresh `invalid_grant` → state `expired`, `onExpired` 정확히 한 번(두 번 불러도), store는 지우지 않음; 연결 전 get → `NotConnectedError`; `disconnect` → revoke POST 시도, 실패해도 clear, state `disconnected`; 4xx/5xx → `Error`에 status 포함.
- [ ] **Step 2: FAIL 확인** (`npx vitest run tests/google/client.test.ts`)
- [ ] **Step 3: 구현**
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): api client with token refresh and expiry state`

### Task 3: Gmail 읽기·나누기·인증번호

**Files:**
- Create: `src/main/google/gmail.ts`
- Test: `tests/google/gmail.test.ts`

**Interfaces:**
- Consumes: `GoogleClient.get`.
- Produces:
  ```ts
  export type MailMeta = { id: string; threadId: string; from: string; fromName: string; subject: string; snippet: string; labels: string[] }
  export type MailKind = { kind: 'code'; code: string } | { kind: 'self' } | { kind: 'person' } | { kind: 'skip' }
  export function findCode(text: string): string | null
  export function classifyMail(m: MailMeta, me: string, bodyText?: string): MailKind
  export function needsBody(m: MailMeta): boolean  // code signal but no code in subject/snippet
  export type Gmail = {
    profile(): Promise<string>                           // emailAddress
    listUnread(q: string, max: number): Promise<{ id: string; threadId: string }[]>
    meta(id: string): Promise<MailMeta>
    full(id: string): Promise<{ text: string; attachments: { filename: string; attachmentId: string; size: number }[] }>
    attachment(msgId: string, attId: string): Promise<Buffer>  // base64url decode
  }
  export function createGmail(c: Pick<GoogleClient, 'get'>): Gmail
  export const WATCH_QUERY = 'in:inbox is:unread newer_than:2d'
  export const PRIMARY_QUERY = 'in:inbox is:unread category:primary'
  ```
- [ ] **Step 1: 테스트**
  - `findCode` 표: "[네이버] 인증번호 [482913]" → 482913; "Your verification code is 731 204" → "731204"(숫자 사이 공백 하나는 합침); "G-584021 is your Google verification code" → "584021"; "Verify: AB12CD" → "AB12CD"; "2026년 12월 인증 안내"(코드 없음) → null; "인증 문의 010-1234-5678" → null; 인증 신호 없는 "주문번호 123456" → null.
  - `classifyMail`: 코드 있는 업데이트 탭 → code; 프로모션 탭 "할인 code SAVE20" → skip(프로모션은 인증 아님); from == me(대소문자 무시) → self; `CATEGORY_PERSONAL` + 타인 → person; 소셜 → skip.
  - `meta` 파싱: `"홍길동 <a@b.com>"` → from `a@b.com`, fromName `홍길동`; 이름 없으면 주소.
  - `full`: multipart 트리에서 text/plain 본문(base64url)과 `filename`이 있는 part 모으기.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현** (Gmail URL `https://gmail.googleapis.com/gmail/v1/users/me/...`, meta는 `format=metadata&metadataHeaders=From&metadataHeaders=Subject`)
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): gmail reading, mail kinds and verification codes`

### Task 4: 첨부 저장

**Files:**
- Create: `src/main/google/attachments.ts`
- Test: `tests/google/attachments.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const MAX_ATTACH_BYTES = 25 * 1024 * 1024
  export function safeFileName(name: string): string
  export function uniquePath(dir: string, name: string, exists: (p: string) => boolean): string
  export function saveAttachments(gmail: Pick<Gmail,'full'|'attachment'>, msgId: string, dir: string,
    io: { exists(p: string): boolean; write(p: string, b: Buffer): void }): Promise<{ saved: string[]; skipped: number }>
  ```
- [ ] **Step 1: 테스트.** `safeFileName`: `..\\..\\evil.exe`→`evil.exe`, `a/b:c*?.txt`→`b_c__.txt`, `CON.txt`→`_CON.txt`, `"  . "`→`attachment`, 제어 문자 → `_`; `uniquePath`: 있으면 `a (1).pdf`, `a (2).pdf`; `saveAttachments`: 합계 25MB 넘는 뒤쪽 첨부는 건너뜀(`skipped`), 모든 경로가 `dir` 안.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): save attachments safely to downloads`

### Task 5: 알림 표와 메일 감시기

**Files:**
- Create: `src/main/google/notices.ts`, `src/main/google/mailWatcher.ts`
- Test: `tests/google/notices.test.ts`, `tests/google/mailWatcher.test.ts`

**Interfaces:**
- Consumes: Task 3 `Gmail`, `classifyMail`, `needsBody`, `WATCH_QUERY`.
- Produces:
  ```ts
  // notices.ts
  export type NoticeAction = { kind: 'copy'; text: string } | { kind: 'open'; url: string } | { kind: 'save'; msgId: string }
  export class Notices { add(a: NoticeAction): ActionId /* `google:<n>` */; get(n: number): NoticeAction | undefined } // keeps the last 50
  export const GMAIL_INBOX = 'https://mail.google.com/mail/u/0/#inbox'
  export const mailUrl = (threadId: string): string // `https://mail.google.com/mail/u/0/#all/${threadId}`
  // mailWatcher.ts
  export type MailState = { seenMail: string[] }  // most recent last, capped at 300
  export class MailWatcher {
    constructor(deps: { gmail: Gmail; me: () => string | null; state: () => MailState; save: (s: MailState) => void;
      notices: Notices; notify: (p: Presentation) => void })
    tick(): Promise<void>   // one check; throws nothing (logs)
  }
  ```
  `notify`는 index.ts에서 `notifyWhenFree`다. 인증 알림 우선(기다리는 인증 알림을 일반 메일이 밀어내지 않음)은 `Orchestrator.notifyWhenFree(p, { priority?: boolean })`로 한다: 대기 중인 것이 priority면 priority 아닌 새 알림은 버린다. 이 변경은 Task 8에서 하고, 여기선 `notify(p, priority)` 두 번째 인자를 넘긴다.
- [ ] **Step 1: 테스트**
  - 첫 tick(seenMail 빈 배열): 메일 5통 → 알림 0, seenMail 5개 저장.
  - 재시작 뒤 1통 새 person → "홍길동: 회의 자료" bubble, `holdMs: HOLD_MS`, `onClick` `google:<n>` → open `mailUrl(threadId)`.
  - code → "네이버 인증번호 482913 · 누르면 복사", priority true, 클릭 → copy 482913; `needsBody`면 `full` 불러 본문에서 찾음.
  - self + 첨부 2 → "나에게 온 메일: 사진 · 첨부 2개, 누르면 저장", 클릭 → save msgId; 첨부 0 → open.
  - person 2통 → "새 메일 2통: 홍길동 외", 클릭 → open `GMAIL_INBOX`.
  - 새 알림 대상 4통(code 1 + 3) → code 따로 하나 + "새 메일 3통" 하나.
  - skip 메일은 알림 없이 seen에 들어감; seenMail 300개 넘으면 오래된 것 버림.
  - `me()`가 null(프로필 못 받음)이면 self 구분 없이 person으로.
  - `Notices`: 51번째 add 뒤 1번 get → undefined.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): mail watcher with baseline, batching and click actions`

### Task 6: 캘린더 읽기·나누기·알림 시간표

**Files:**
- Create: `src/main/google/calendar.ts`, `src/main/google/reminders.ts`, `src/main/google/calendarWatcher.ts`
- Test: `tests/google/calendar.test.ts`, `tests/google/reminders.test.ts`, `tests/google/calendarWatcher.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // calendar.ts
  export type CalEvent = { id: string; title: string; start: Date; allDay: boolean; end: Date; link?: string /* https htmlLink */; meet?: string /* https hangoutLink */ }
  export type EventKind = 'meeting' | 'deadline' | 'todo'
  export function classifyEvent(e: { title: string; allDay: boolean }): EventKind  // "마감" first
  export type NewEvent = { title: string; date: string /* YYYY-MM-DD */; time: string /* HH:MM or '' */ }
  export type Calendar = { list(from: Date, to: Date): Promise<CalEvent[]>; insert(e: NewEvent, tz: string): Promise<void> }
  export function createCalendar(c: Pick<GoogleClient,'get'|'post'>): Calendar
  export const CALENDAR_URL = 'https://calendar.google.com/calendar/r'
  // reminders.ts
  export type Reminder = { key: string; kind: 'meetingSoon' | 'meetingNow' | 'deadlineEve' | 'deadlineDay'; event: CalEvent }
  export function dueReminders(events: CalEvent[], now: Date, fired: Record<string, number>): Reminder[]
  export function todoDigest(events: CalEvent[], now: Date, lastDate: string | null): CalEvent[] | null // null = not due
  export function reminderText(r: Reminder): string
  export function localDate(d: Date): string // YYYY-MM-DD local
  // calendarWatcher.ts
  export type CalState = { firedReminders: Record<string, number>; todoDigestDate: string | null }
  export class CalendarWatcher {
    constructor(deps: { calendar: Calendar; now: () => Date; state: () => CalState; save: (s: CalState) => void; notices: Notices; notify: (p: Presentation) => void })
    refresh(): Promise<void>  // list today 00:00 .. day after tomorrow 00:00; keeps last good list on failure
    tick(): void              // reminders + todo digest from the cached list; prunes keys older than 3 days
    events(): CalEvent[]
  }
  ```
- [ ] **Step 1: 테스트**
  - `classifyEvent`: "보고서 마감"(종일) → deadline, "마감 회의"(시각) → deadline, "스탠드업"(시각) → meeting, "장보기"(종일) → todo.
  - 목록 파싱: `start.date` → allDay, `status: 'cancelled'` 제외, `htmlLink`가 https 아니면 버림; `insert` 본문: 시각 있음 → `dateTime` `2026-12-06T15:00:00`+`timeZone`, end +1h; 종일 → `date` 와 다음 날 `end.date`.
  - `dueReminders`(회의 15:00): 14:49 → 없음; 14:50 → meetingSoon; 14:59 이미 fired → 없음; 15:00 → meetingNow; 15:06 → 없음(늦게 깸); 14:40에 자고 15:20에 깸 → 없음.
  - 마감(종일 12-06): 12-05 17:59 → 없음; 12-05 18:00 → deadlineEve; 12-06 08:59 → 없음; 12-06 09:00 → deadlineDay; 12-06 23:00 → deadlineDay(종일은 그날 끝까지). 시각 마감 12-06 13:00: 12-06 14:00 → 없음.
  - 키 `${id}|${kind}|${start.toISOString()}`; 시작이 바뀐 일정은 다시 알림.
  - `todoDigest`: 05:59 → null; 06:00 lastDate 어제 → 오늘 할 일 목록; lastDate 오늘 → null; 할 일 없음 → `[]`(watcher는 날짜만 저장하고 띄우지 않음).
  - `reminderText`: "10분 뒤 회의: 스탠드업 (15:00)", "지금 회의: 스탠드업", "내일 마감: 보고서", "오늘 마감: 보고서 (18:00)"(종일이면 시각 없음). 할 일 "오늘 할 일: A, B, C 외 1개".
  - watcher: 회의 클릭 → open meet(있으면) 아니면 link; 할 일 클릭 → open `CALENDAR_URL`; fired 3일 지난 키 정리; refresh 실패 → 이전 목록 유지.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현** (Calendar URL `https://www.googleapis.com/calendar/v3/calendars/primary/events`)
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): calendar reading, event kinds and reminder schedule`

### Task 7: 날짜·시각 규칙

**Files:**
- Create: `src/main/google/dateParse.ts`
- Test: `tests/google/dateParse.test.ts`

**Interfaces:**
- Consumes: `parseKoreanNumber` (`commands/koreanNumber.ts`), `NewEvent`.
- Produces:
  ```ts
  /** null: not an add-event sentence. { needsAi }: add-event verb seen but date/title not read. */
  export function parseAddEvent(text: string, now: Date): { event: NewEvent } | { needsAi: true } | null
  export function parseScheduleQuery(text: string): 'today' | 'tomorrow' | null   // "오늘 일정 알려줘"
  export function isMailQuery(text: string): boolean                               // "메일 온 거 있어?", "안 읽은 메일"
  ```
- [ ] **Step 1: 테스트** (now = 2026-12-05 토 10:00 로컬)
  - "내일 오후 3시에 치과 일정 잡아줘" → `{title:'치과', date:'2026-12-06', time:'15:00'}`
  - "12월 10일 보고서 마감 추가해줘" → `{title:'보고서 마감', date:'2026-12-10', time:''}`
  - "금요일에 장보기 할 일 넣어줘" → date '2026-12-11', title '장보기 할 일'
  - "다음 주 월요일 아침 9시 반 스탠드업 회의 등록해줘" → date '2026-12-07', time '09:30', title '스탠드업 회의'
  - "3시에 치과 약속 잡아줘" → 오늘 15:00; "9시에 운동 일정 추가" → 지났으므로 내일 09:00
  - "모레 저녁 7시 저녁 약속 잡아줘" → '2026-12-07' '19:00', title '저녁'
  - "십이월 삼십일일 휴가 일정 추가해줘" → '2026-12-31'; "2월 30일 …" → needsAi
  - "다음 주 셋째 금요일 회의 잡아줘" → needsAi; "일정 잡아줘" → needsAi(제목 없음)
  - "크롬 켜줘", "서버 켜줘" → null
  - `parseScheduleQuery`: "오늘 일정 알려줘"/"오늘 일정 뭐야"/"내일 일정 있어?" ; "오늘 일정 잡아줘" → null
  - `isMailQuery`: "메일 온 거 있어", "안 읽은 메일 보여줘", "새 메일 있어?" true; "메일 앱 켜줘" false
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현** (저장 동사 `/(잡아|추가|저장|넣어|등록|만들어)/`; 날짜 없는 저장 문장은 일정·약속·회의·마감·할 일 말이 있어야 일정으로 봄)
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(google): rule-based korean date and time parsing for events`

### Task 8: 의도·매처·오케스트레이터 연결

**Files:**
- Modify: `src/main/commands/types.ts` (Intent 3개, ActionId `google:<n>`, `isActionId`), `src/main/commands/matcher.ts` (일정·메일 규칙을 launchApp 규칙보다 먼저), `src/main/orchestrator.ts`, `src/main/learn/*`(새 kind가 학습되지 않게, 타입 오류가 나는 곳만)
- Create: `src/main/google/tools.ts`
- Test: `tests/commands/matcher.test.ts`, `tests/commands/types.test.ts`, `tests/orchestrator.test.ts`, `tests/google/tools.test.ts`

**Interfaces:**
- Consumes: Task 5 `Notices`, Task 6 `Calendar`·`classifyEvent`, Task 7 `parseAddEvent`·`parseScheduleQuery`·`isMailQuery`.
- Produces:
  ```ts
  // Intent additions
  | { kind: 'addEvent'; event: NewEvent } | { kind: 'addEventAi' }   // addEventAi: rules saw the verb, AI reads the date
  | { kind: 'showSchedule'; day: 'today' | 'tomorrow' } | { kind: 'showMail' }
  // google/tools.ts
  export type GoogleTools = {
    addEvent(e: NewEvent): Promise<ToolOutcome>      // confirm card; run inserts then "저장했어요: …"
    showSchedule(day: 'today'|'tomorrow'): Promise<ToolOutcome>
    showMail(): Promise<ToolOutcome>
    action(n: number): Promise<ToolOutcome | null>   // google:<n> click
  }
  export function createGoogleTools(deps: { client: () => GoogleState; calendar: Calendar; gmail: Gmail; notices: Notices;
    now: () => Date; tz: string; copy(t: string): void; openUrl(u: string): void; saveAttachments(msgId: string): Promise<string[]>;
    reveal(p: string): void; afterInsert(): void }): GoogleTools
  // Orchestrator Deps additions
  google?: GoogleTools
  notifyWhenFree(p, opts?: { priority?: boolean })
  ```
- [ ] **Step 1: 테스트**
  - types: `isActionId('google:12')` true, `'google:'`·`'google:1234567'` false.
  - matcher: "내일 오후 3시에 치과 일정 잡아줘" → addEvent; "다음 주 셋째 금요일 회의 잡아줘" → addEventAi; "오늘 일정 알려줘" → showSchedule today; "메일 온 거 있어" → showMail; "크롬 켜줘" 그대로 launchApp.
  - tools: 연결 안 됨 → bubble "Google에 연결되지 않았어요. 트레이에서 'Google 연결'을 눌러 주세요"; addEvent → confirm card 제목 "일정을 저장할까요?", 줄 제목/날짜 "12월 6일 (일)"/시간 "오후 3:00~4:00"/종류 "회의", 버튼 `yes` "저장"·`no` "취소"; run → insert 호출 + "저장했어요: 12월 6일 오후 3시 치과" + afterInsert; insert 실패 → "일정을 저장하지 못했어요"; showSchedule 빈 → "오늘 일정이 없어요", 있음 → card 줄 "15:00 스탠드업"/"종일 장보기", 버튼 "캘린더 열기"(`google:<n>`); showMail → 최대 5통 "홍길동 — 제목", 없음 "안 읽은 메일이 없어요"; action copy → copy + "복사했어요"; save → 저장 후 reveal(첫 파일) + "다운로드 폴더에 저장했어요: a.pdf 외 1개", 0개 → "저장할 첨부가 없어요"; open → openUrl(https만).
  - orchestrator: `handleAction('google:3')` → `google.action(3)` 결과 표시; addEvent intent → confirm card 뜨고 "응" → run; `addEventAi`는 AI로 넘어감(ai 없으면 "아직 모르는 명령이에요"); `deps.google` 없음 → 연결 안 됨 bubble; google 명령은 `learning.learn`을 부르지 않음; history 기록은 kind만(value·title 없음); `notifyWhenFree(p, {priority:true})` 대기 중이면 뒤이은 일반 알림이 그것을 바꾸지 않음, priority 알림은 일반 대기 것을 바꿈.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현** (`run()` switch에 새 kind; `didWork`/`detail`의 비프로젝트 목록에 추가; 학습 제외는 `learnPhrase`에서 google kind면 null)
- [ ] **Step 4: `npm test`, `npm run typecheck` PASS**
- [ ] **Step 5: Commit** `feat(google): event and mail intents, click actions and priority notices`

### Task 9: AI 도구 (addEvent·showSchedule·showMail)

**Files:**
- Modify: `src/main/ai/types.ts` (`AiContext.google?: { today: string /* "2026-12-05 토요일" */ }`), `src/main/ai/claudeInterpreter.ts`
- Test: `tests/ai/claudeInterpreter.test.ts`

**Interfaces:**
- Consumes: Task 8 intents.
- Produces: `buildTools(ctx)`는 `ctx.google`이 있을 때만 세 도구를 `showClaude` 뒤·web_search 앞에 넣는다. `addEvent` 속성 `title`·`date`·`time` 모두 required; `showSchedule` `day` enum `['today','tomorrow']` required; `showMail` 속성 없음. `interpret`는 `ctx.google`이 있으면 사용자 메시지를 `(오늘: ${today})\n${text}`로 보낸다. `toIntent`: date `/^\d{4}-\d{2}-\d{2}$/`이고 실제 날짜이며 오늘±366일 안, time `''` 또는 `/^([01]\d|2[0-3]):[0-5]\d$/`, title 비지 않음(60자 자름) → `addEvent`, 아니면 unknown. 시스템 프롬프트에 "8) 일정 추가는 addEvent, date는 오늘 기준으로 계산" 한 줄.
- [ ] **Step 1: 테스트**: 'API schema limits'에 `google` 넣은 컨텍스트로 선택 속성 ≤24 그리고 정확히 18; google 없으면 세 도구 없음; addEvent 검사 표(잘못된 날짜 2026-02-30, 시간 25:00, 빈 제목 → unknown); 메시지 앞 줄.
- [ ] **Step 2: FAIL 확인**
- [ ] **Step 3: 구현**
- [ ] **Step 4: PASS 확인**
- [ ] **Step 5: Commit** `feat(ai): event and mail tools when google is connected`

### Task 10: index.ts 연결·트레이·저장소

**Files:**
- Modify: `src/main/store/jsonStore.ts` (`Memory.google`), `src/main/index.ts`, `.gitignore`(루트: `google-client.json`, `google-token.bin`)
- Test: `tests/store/jsonStore.test.ts`(기본값 `google: null`)

**Interfaces:**
- Consumes: 모든 앞 Task.
- Produces: 트레이 "Google 연결" / "Google 연결 끊기 (메일)"; 연결 시 `waitForCode`(listen = `http.createServer` 127.0.0.1:0, 5분) → `exchangeCode` → `client.connected` → profile → `memory.google = { email, seenMail: [], firedReminders: {}, todoDigestDate: null }`; 시작 시 토큰 있으면 감시 시작. 타이머: 메일 20초(실패 연속이면 2배씩 최대 5분), 캘린더 refresh 5분, tick 30초; 끊기·만료면 멈춤. 만료 알림 문구 "Google 연결이 끊겼어요. 트레이에서 다시 연결해 주세요". 클라이언트 파일 없음 → "google-client.json이 없어요. 준비 방법은 문서를 봐 주세요". safeStorage 불가 → "토큰을 안전하게 저장할 수 없어요".
- [ ] **Step 1: jsonStore 테스트 추가 → FAIL**
- [ ] **Step 2: 구현 (index.ts는 단위 테스트 없음, 기존 관례)**
- [ ] **Step 3: `npm test`, `npm run typecheck`, `npx electron-vite build` PASS**
- [ ] **Step 4: Commit** `feat(google): connect from tray and run mail and calendar watchers`

### Task 11: 실제 호출 확인과 문서

- [ ] **Step 1:** 실제 `ANTHROPIC_API_KEY`로 `google`이 있는 컨텍스트의 `interpret("다음 주 셋째 금요일 오후 2시 치과 일정 잡아줘")`를 한 번 불러 400이 아니고 `addEvent`가 오는지 본다(스크래치 스크립트, 커밋 안 함).
- [ ] **Step 2:** CLAUDE.md 구조 절에 Google 연결 한 단락, 로드맵 3단계 `[추가]`에 결과와 PC 확인 목록.
- [ ] **Step 3: Commit** `docs: google connection in CLAUDE.md and roadmap`
