# 하루 구조: Google 연결

[목차](README.md)

**Google 연결** (`app/src/main/google/`, 설계 `specs/2026-12-05-haru-google-design.md`): 사용자가 만든 OAuth 데스크톱 클라이언트(`%APPDATA%\Haru\google-client.json`, 준비는 `docs/google-setup.md`)로 트레이 "Google 연결" → `127.0.0.1` loopback + PKCE(`oauth.ts`). 받은 권한에 `gmail.readonly`·`calendar.events`가 다 없으면 연결하지 않는다. refresh token은 `safeStorage`(DPAPI)로 `google-token.bin`에만(`tokenStore.ts`), 계정·본 메일 id·기준 시각·띄운 알림은 `memory.json`의 `google`. Google API는 주입한 `fetch`로 직접 부른다(`client.ts`, 401이면 한 번 갱신, `invalid_grant`면 "끊김" 알림 한 번). 모두 `service.ts`가 묶는다(타이머·파일·브라우저 주입, index.ts는 Electron 함수만 넘김).
- Gmail(`mailWatcher.ts`, 20초, 실패하면 최대 5분까지 늘림, 검색 `in:inbox newer_than:2d (is:unread OR from:me)`): 처음 연결한 확인은 기록만(`seenMail: null`, 그때 시각 `mailSince`), 그 뒤 새 메일만(기준 시각보다 오래된 메일은 무시). 한 번에 알림 하나: 인증번호(`gmail.ts` `findCode`, 프로모션 탭 제외, `notifyWhenFree(p, {priority})`로 일반 알림에 안 밀림) > 한 통(나에게 온 메일은 첨부 저장, 기본 탭 사람 메일은 Gmail 열기) > "새 메일 N통". 첨부는 다운로드 폴더에 이름 다듬어 저장하고 `showItemInFolder`만(`attachments.ts`, 25MB).
- 캘린더(`calendarWatcher.ts`): 5분마다 오늘~모레를 읽고 30초마다 `reminders.ts` `dueReminders`로 고른다(창을 지나면 건너뜀, 띄운 키는 3일 기억). 제목에 "마감"=마감(전날 18시·당일 9시), 시각 있음=회의(10분 전·시작), 종일=할 일(06시 이후 하루 한 번 모아서).
- 말: "내일 오후 3시 치과 일정 잡아줘"는 `dateParse.ts` 규칙 → 확인 카드("일정을 저장할까요?") → 저장. 규칙이 날짜를 못 읽으면 매처가 null을 돌려 AI의 `addEvent`(속성 모두 필수, 연결됐을 때만, 사용자 메시지 앞에 오늘 날짜)로 간다. "오늘/내일 일정", "메일 온 거 있어?"는 카드. Google 명령은 말투 학습 대상이 아니고 실행 기록에는 문장 없이 종류만 남는다. 알림·카드 버튼은 `google:<n>` ActionId(`notices.ts`, 최근 50개). AI·기록에 메일·일정 내용은 보내지 않는다.
