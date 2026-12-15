# 하루 구조: 화면 (캐릭터·대화 판·카드)

[목차](README.md)

3.6단계 ③(2026-12-15)에서 말풍선·카드·로그 패널을 **대화 판**과 **작은 카드**로 나눴다. 설계는 `specs/2026-12-10-haru-ui-design.md`, 색은 `docs/design-colors.md`.

## 창 셋

모두 항상 위이고 **포커스를 받지 않는다**(`focusable: false`, `showInactive()`). 눌러도, 휠을 굴려도 앞 창은 그대로다. 설정 창은 5단계에서 더한다.

| 창 | 파일 | 내용 |
|---|---|---|
| 캐릭터 | `overlay.ts`, `overlayWindow.ts`, `renderer/index.html`·`main.ts`·`overlay.css` | 420×320 투명 창. 캐릭터와 들은 말 한 줄. 캐릭터 위에서만 마우스를 받음(`haru:interactive`) |
| 대화 판 | `ui/surfaceWindows.ts` `createSheetWindow`, `renderer/sheet.*` | 하루가 사는 구석. 읽을 것·고를 것. 뒤가 흐린 acrylic(`sheetGlass: 'solid'`면 짙은 면) |
| 카드 | `createCardsWindow`, `renderer/cards.*` | 같은 쪽 위. 작업 영역 높이의 투명 창이고 카드 밖은 클릭이 통과. 뒤를 흐리게 못 하므로 `--haru-glass-solid` |

캐릭터를 끌면 메인이 커서를 따라 창을 옮기고, 놓으면 `overlayLayout()`이 작업 영역 안에 둔다(`memory.json`의 `characterPos`). 판이 열리면 캐릭터는 작아져 **판 안 오른쪽 아래**로 들어가고 닫히면 제자리로 돌아온다(2026-12-15 사용자 결정. 작은 카드만 뜰 때는 제자리). 실제로는 캐릭터 창의 그림이 사라지고(`haru:home`) 판 아래 줄의 작은 그림이 나타난다(`SheetView.character`: `in`·`out`·`hidden`). 상태·이미지·들은 말은 `send()`가 두 창에 같이 보낸다. 판 안의 하루를 누르면 판이 닫히고, 우클릭은 같은 메뉴다. 끌어 옮기기는 제자리에서만 된다. 말하는 중인 글은 판이 열려 있으면 판 아래 줄에 보인다.

## 무엇이 어디로 가나

모든 표시는 `orchestrator`의 `notify()`(대답)·`notifyWhenFree()`(묻지 않은 알림)·`progress()`(도는 일)에서 나와 `PresentMeta`(`from: 'reply' | 'notice'`, `priority`)와 함께 `Surfaces.present`로 간다.

| 온 것 | 자리 |
|---|---|
| 짧은 대답 | 판이 열려 있으면 판에 한 줄, 아니면 결과 카드(`resultCardSeconds`, 기본 4초. 버튼이 있으면 10초) |
| 긴 대답·여러 줄·고르기·로그(`isSheetWorthy`) | 판을 연다 |
| 확인(예/아니요) | 판이 열려 있으면 판, 아니면 카드(30초, 남은 시간 막대) |
| 묻지 않은 알림 | 10초 카드. 긴 것은 제목만 있는 "보기" 카드 |
| 도는 일(맡긴 일) | 진행 카드. 끝날 때까지, "취소". 끝난 결과 카드는 누를 때까지(`keep`) |

- 카드는 확인 → 진행 → 알림 → 결과 순서로 5개까지, 나머지는 "그 밖 N개"(`cardStack.ts`). 마우스를 올려 두면 확인 말고는 시간이 멈춘다.
- **답할 수 있는 카드는 늘 하나**다. 오케스트레이터는 질문 하나·답 하나만 들고 있으므로 새 표시가 오면 옛 카드의 그에 묶인 버튼(`BOUND`)을 뗀다. 옛 "예"가 새 질문에 답하면 안 된다.
- 판이 닫힐 때 기다리던 확인은 남은 시간 그대로 카드로 옮긴다. 확인 카드는 판이 닫혀도 살아 있다.
- 판 닫힘: ✕, "됐어"(기다리는 확인이 없을 때. 계속 듣는 중에는 호출어 없이도 되고, 단축키로 말하면 "그만"도 됨), 다른 창으로 감(열려 있을 때만 300ms마다 앞 창을 봄). 하루가 일하는 동안과 끝난 뒤 3초 안의 창 변화는 하루가 한 것으로 보고 안 닫는다. 📌이면 창이 바뀌어도 남는다. 캐릭터를 누르면 이어서 다시 열린다.
- 판 높이는 내용만큼이고 열려 있는 동안은 커지기만 한다(`sheetHeight`). 판이 새로 열리거나 "새 대화"면 `round`가 올라가고, 그 전에 잰 높이는 버린다.
- 전체 화면(브라우저·영상·발표, `game/detect.ts` `isFullscreen`)에서는 알림을 모았다가 나올 때 보인다. 급한 것과 확인은 바로 보인다.
- 숨기기는 캐릭터만 숨긴다. 부른 대답과 카드는 보인다.
- 판 내용은 메모리에만 있고 파일에 쓰지 않는다. 스크린샷을 AI에 보낼 때 하루 창은 뺀다.

## `app/src/main/ui/`

Electron 없이 시험하는 모듈: `layout.ts`(자리 계산), `sheetModel.ts`(대화 항목), `cardStack.ts`(카드), `surfaces.ts`(위 규칙 전부). `surfaceWindows.ts`만 BrowserWindow를 안다. 렌더러는 받은 것을 그리기만 한다: `ui/markdown.ts`(HTML을 만들지 않고 블록으로), `ui/render.ts`(DOM), `ui/cardParts.ts`(버튼·남은 시간·바뀐 것만 다시 그리는 `KeyedList`), `ui/resultMark.ts`(✓는 끝났다고 분명히 말하는 문장에만). 색은 `renderer/tokens.css` 한 곳에만 적는다.

말로 다루기(`Intent` `ui`): "글자 크게/작게 해줘"(2px씩, `sheetFontSize`), "새 대화", "복사해줘"(떠 있는 답 먼저, 없으면 판의 마지막 답), "코드 복사해줘".

## IPC 채널

preload(`src/preload/index.ts`)에 모여 있다. 메인은 보낸 창을 확인한다.

- 캐릭터: `haru:shown`(결과가 떠 있는지), `haru:heard`, `haru:state`, `haru:side`, `haru:beside`, `haru:drag`, `haru:interactive`, `haru:open-sheet`, `haru:home`(제자리에 있는지)
- 판: `haru:sheet`(보낼 내용), `haru:sheet:height`·`pin`·`close`·`stop`(`stop`은 뇌 계획에서 연결), `haru:copy`, `haru:open-url`(http(s)만)
- 카드: `haru:cards`, `haru:cards:hover`
- 둘 다: `haru:act`(버튼. `n`으로 그 카드가 아직 답할 수 있는지 메인이 다시 봄)

## 들은 말

`haru:heard`, `voice/heard.ts` `heardFor`, 렌더러 `heardLine.ts`: 녹음하는 동안 `partial`을 흐린 글로, 끝나면 Whisper 문장을 "들은 말: …"로 캐릭터 옆에 **한 줄**(앞을 "…"로 줄여 최대 40자) 보인다. 결과가 떠 있는 동안 남고 같이 사라진다. 결과가 없으면 8초 뒤(일하는 동안은 기다림), 끝나지 않은 글은 마지막으로 바뀐 20초 뒤, 무시된 말·빈 글·오류·게임 모드 켜짐은 바로 지운다. 숨긴 동안에는 실시간 글을 보내지 않는다. 기록에 남기지 않는다. 끝난 문장은 판의 내 말이나 결과 카드의 윗줄이 된다. 미리 실행한 결과 뒤 2.5초 안에 온 문장은 그 결과 앞에 붙는다.
