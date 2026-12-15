# 하루 디자인 가이드 (색)

> 이 문서는 하루 화면(캐릭터 · 대화 판 · 진행 카드 · 설정 창 · 트레이)에 **어떤 색을 어디에 쓰는지** 정한다.
> 화면 구조와 동작은 `docs/superpowers/specs/2026-12-10-haru-ui-design.md`를 따른다. 이 문서는 그중 **5.6 모양의 색 부분을 바꾼다**(분홍 → 수면 민트).
> 결정: 2026-12-15, 사용자. 메인 컬러 "수면 민트" `#6EE7C8`.

---

## 1. 원칙

1. **하루는 어두운 유리 위에서만 산다.** 판·카드·설정 창 모두 어두운 바탕이다. 밝은 테마는 만들지 않는다.
2. **민트는 "하루가 하는 일"의 색이다.** 강조·버튼·진행·선택·내 말칸·듣는 중 표시. 그 밖의 곳에 장식으로 쓰지 않는다.
3. **금빛은 화면당 한 군데.** 새로 온 알림 표시 같은 "지금 봐야 할 것 하나"에만 쓴다. 민트와 금빛이 같이 많이 나오면 둘 다 강조가 안 된다.
4. **상태색은 민트와 겹치지 않는다.** 성공은 민트 그대로, 경고는 주황, 위험은 빨강. 금빛을 경고 대신 쓰지 않는다(노랑·주황이 비슷해 헷갈림).
5. **색만으로 뜻을 전하지 않는다.** 실패·경고·권한 기다림에는 늘 글자나 기호(✓, ✕, "권한 기다림")를 같이 쓴다.
6. **색은 토큰으로만 쓴다.** CSS에 hex를 직접 쓰지 않는다. 아래 2절의 변수를 `:root`에 한 번 두고 `var(--haru-…)`로 쓴다.

---

## 2. 색 토큰

`app/src/renderer/`의 공용 CSS(예: `tokens.css`)에 그대로 넣는다.

```css
:root {
  /* 바탕 */
  --haru-bg:            #0E1614;                  /* 숲빛 검정. 유리를 못 쓸 때의 바탕, 코드 블록 바깥 */
  --haru-glass:         rgb(16 26 24 / 0.82);     /* 판·카드·설정 창 바탕 (acrylic 위) */
  --haru-glass-solid:   rgb(16 26 24 / 0.94);     /* acrylic이 안 될 때 (UI 설계 5.6) */
  --haru-glass-border:  rgb(255 255 255 / 0.08);  /* 유리 테두리 */
  --haru-raised:        rgb(255 255 255 / 0.06);  /* 판 안 카드, 입력칸, 하루 답 위 버튼 */
  --haru-hover:         rgb(255 255 255 / 0.10);  /* 마우스를 올린 줄·버튼 */
  --haru-line:          rgb(255 255 255 / 0.10);  /* 구분선, 진행 막대 바탕 */
  --haru-code-bg:       rgb(0 0 0 / 0.30);        /* 코드 블록 */

  /* 글자 */
  --haru-text:          #ECF3F0;                  /* 안개 흰색. 본문 */
  --haru-text-2:        #9FB3AD;                  /* 이끼 회색. 부제, 시간, "말로도:", 받아 적는 중인 글 */
  --haru-text-3:        rgb(236 243 240 / 0.40);  /* 자리 표시 글, 꺼진 항목 (읽을 글에는 쓰지 않음) */

  /* 메인: 수면 민트 */
  --haru-accent:        #6EE7C8;                  /* 강조, 기본 버튼, 진행 막대, 내 말칸, 켜진 토글 */
  --haru-accent-hover:  #8DF0D6;
  --haru-accent-press:  #4FD1B0;
  --haru-on-accent:     #0E1614;                  /* 민트 위 글자. 흰 글자 금지 */
  --haru-accent-soft:   rgb(110 231 200 / 0.16);  /* 선택된 줄, 판 안 카드 강조 바탕 */
  --haru-accent-line:   rgb(110 231 200 / 0.45);  /* 강조 테두리, 포커스 링 */
  --haru-accent-shadow: #1C3B35;                  /* 민트 그림자. 반투명을 못 쓰는 곳의 선택 바탕 */
  --haru-accent-deep:   #0D7A63;                  /* 깊은 민트. 밝은 바탕 위에 민트가 필요할 때만 (트레이 아이콘 등) */

  /* 서브 */
  --haru-teal:          #2A7F73;                  /* 물그림자 청록. 보조 버튼 면, 2순위 막대. 글자색 금지 */
  --haru-highlight:     #F2CF73;                  /* 햇살 금빛. 새 알림 표시 하나. 화면당 한 군데 */

  /* 상태 */
  --haru-success:       var(--haru-accent);
  --haru-warning:       #FF9F5A;                  /* 경고 주황: 권한 기다림, 확인 시간 거의 끝, 비용 한도 가까움 */
  --haru-danger:        #FF6B6B;                  /* 위험 빨강: 실패, 오류, 지우기·되돌릴 수 없는 일 */
  --haru-warning-soft:  rgb(255 159 90 / 0.16);
  --haru-danger-soft:   rgb(255 107 107 / 0.16);
}
```

### 대비 (숲빛 검정 `#0E1614` 기준, 직접 계산함)

| 글자 | 대비 | 쓸 수 있는 곳 |
|---|---|---|
| `--haru-text` `#ECF3F0` | 16.3 : 1 | 모든 글 |
| `--haru-accent` `#6EE7C8` | 12.2 : 1 | 모든 글 |
| `--haru-on-accent` 민트 위 `#0E1614` | 12.2 : 1 | 버튼·내 말칸 안 글 |
| `--haru-highlight` `#F2CF73` | 12.2 : 1 | 모든 글 |
| `--haru-warning` `#FF9F5A` | 9.1 : 1 | 모든 글 |
| `--haru-text-2` `#9FB3AD` | 8.3 : 1 | 모든 글 |
| `--haru-danger` `#FF6B6B` | 6.6 : 1 | 모든 글 |
| `--haru-teal` `#2A7F73` | 3.8 : 1 | **글자 금지.** 면·선만 |
| `--haru-accent-deep` 흰 바탕 위 | 5.0 : 1 | 밝은 바탕 위 글자 |

유리는 뒤 배경에 따라 밝기가 바뀐다. 밝은 배경화면 위에서도 위 대비가 유지되도록 `--haru-glass`의 불투명도(0.82)를 낮추지 않는다.

---

## 3. 화면별 색

### 3.1 캐릭터

기본 캐릭터(`default-character.svg`)는 몸 `#6EE7C8`, 테두리 `#4FD1B0`, 눈·입 `#0E1614`, 볼 `#0D7A63` 35% (2026-12-15 사용자 결정). 이미지 파일이라 토큰을 못 쓰므로 토큰을 바꾸면 같이 고친다.

| 상태 | 색 |
|---|---|
| 대기 | 색 표시 없음 (캐릭터 이미지만) |
| 듣는 중 | 캐릭터 둘레에 `--haru-accent` 빛(은은하게 숨 쉬듯). 판이 닫혀 있을 때 "듣는 중" 표시도 같은 색 |
| 고민 중 | "● ● ●" `--haru-text-2`, 지금 깜빡이는 점만 `--haru-accent` |
| 완료 | ✓ `--haru-accent`, 잠깐 보이고 사라짐 |
| 실패 | ✕ `--haru-danger` |
| 게임 모드 | 지금처럼 회색 처리 (색 토큰 안 씀) |
| 받아 적는 글 (캐릭터 옆) | `--haru-text-2`, 흐리게 |

### 3.2 대화 판

| 요소 | 바탕 | 글자 / 선 |
|---|---|---|
| 판 바탕 | `--haru-glass` (+ acrylic) | 테두리 `--haru-glass-border` |
| 내 말칸 (오른쪽) | `--haru-accent` | `--haru-on-accent` |
| 하루 답 | 바탕 없음 | `--haru-text` |
| 답 속 링크 | 바탕 없음 | `--haru-accent`, 밑줄 |
| 답 속 굵은 글·제목 | 바탕 없음 | `--haru-text` (민트로 칠하지 않음) |
| 코드 블록 | `--haru-code-bg` | `--haru-text`, Consolas |
| "복사" · "열기" · "폴더에서 보기" 버튼 | `--haru-raised`, 올리면 `--haru-hover` | `--haru-text-2` |
| "▸ 한 일 N개" (접힘) | 바탕 없음 | `--haru-text-2`, 펼친 도구 이름 `--haru-text` |
| 빠른 길 한 줄 "✓ 크롬을 열었어요" | 바탕 없음 | ✓ `--haru-accent`, 글 `--haru-text-2` |
| 생각 중 "● ● ●" | 바탕 없음 | 3.1 고민 중과 같음 |
| "↓ 새 글" | `--haru-accent-soft` | `--haru-accent` |
| 아래 줄 "듣고 있어요" · "말하는 중" | 바탕 없음 | 점 `--haru-accent`, 글 `--haru-text-2` |
| ■ 멈춤 버튼 | `--haru-raised` | `--haru-text`, 올리면 `--haru-danger` |
| ✕ 닫기 · 📌 고정 | 바탕 없음 | `--haru-text-2`, 고정된 동안 📌만 `--haru-accent` |
| 오류 한 줄 (키 없음, 네트워크, 비용 한도) | `--haru-danger-soft` | 글 `--haru-danger`, "설정 열기" 버튼은 보조 버튼 |
| 판 안 확인·선택 카드 | 3.4 확인 카드와 같음 | |
| 현황 목록 | 3.5 | |

### 3.3 진행 카드

| 요소 | 색 |
|---|---|
| 카드 바탕 | `--haru-glass`, 테두리 `--haru-glass-border` |
| 제목 (굵게) | `--haru-text` |
| 부제 (받아 적은 말·단계·걸린 시간) | `--haru-text-2` |
| 진행 막대 | 바탕 `--haru-line`, 채움 `--haru-accent` |
| 끝을 모르는 진행 (도는 막대) | 채움 `--haru-teal`이 흐름 |
| 단계 표시 "크롬 왼쪽 ✓" | ✓ `--haru-accent` |
| 끝남 "✓ ○○ 끝났어요 · 결과 보기" | ✓ `--haru-accent`, "결과 보기"는 기본 버튼 |
| 실패 | 왼쪽 세로줄 3px `--haru-danger`, ✕와 글 `--haru-danger` |
| 취소 버튼 | 보조 버튼 |
| 묻지 않은 알림 (메일·일정·Claude Code·루틴) | 새로 온 동안 제목 앞 점 하나 `--haru-highlight`. **금빛은 여기서만** |
| Claude Code 권한 기다림 알림 | 왼쪽 세로줄 3px `--haru-warning`, "권한 기다림" 글자 `--haru-warning` |
| "그 밖 N개" | `--haru-text-2` |

### 3.4 확인 카드 (판 안 · 카드 둘 다)

일의 무게에 따라 기본 버튼 색만 바뀐다.

| 일 | "실행" 버튼 | 카드 테두리 |
|---|---|---|
| 일반 (앱 켜기, 창 배치, 입력) | 기본 버튼 (민트) | `--haru-glass-border` |
| 밖으로 나가는 일 (메일·메시지 보내기, 올리기) | 기본 버튼 (민트) | `--haru-accent-line` |
| 지우기 · 되돌릴 수 없는 일 | 위험 버튼 (빨강) | `--haru-danger` 45% |

- "취소"는 늘 보조 버튼.
- 30초 남은 시간 막대: 바탕 `--haru-line`, 채움 `--haru-text-2`. **마지막 5초는 `--haru-warning`.**
- 카드 맨 위 받아 적은 말: `--haru-text-2`.

### 3.5 현황 목록 ("클로드 뭐 하고 있어?")

| 줄 상태 | 앞 점 | 상태 글 |
|---|---|---|
| 권한 기다림 (맨 위) | `--haru-warning` | `--haru-warning` |
| 실행 중 | `--haru-accent` | `--haru-text-2` |
| 끝남 | `--haru-text-3` | `--haru-text-2` |
| 실패 | `--haru-danger` | `--haru-danger` |

"보기" · "요약" 버튼은 보조 버튼.

### 3.6 설정 창

| 요소 | 색 |
|---|---|
| 창 바탕 | `--haru-glass` (설정 창은 포커스를 받으므로 acrylic이 잘 유지됨) |
| 왼쪽 묶음 목록 | 글 `--haru-text-2`, 올리면 `--haru-hover`, **선택된 묶음** 바탕 `--haru-accent-soft` + 글 `--haru-accent` |
| 항목 이름 | `--haru-text` |
| 항목 설명, "말로도: …" | `--haru-text-2` |
| 토글 | 꺼짐: 바탕 `--haru-line`, 손잡이 `--haru-text-2` / 켜짐: 바탕 `--haru-accent`, 손잡이 `--haru-on-accent` |
| 슬라이더 (크기·불투명도·글자 크기) | 길 `--haru-line`, 채운 길과 손잡이 `--haru-accent` |
| 입력칸 (API 키, 이름) | 바탕 `--haru-raised`, 테두리 `--haru-line`, 포커스 테두리 `--haru-accent-line` |
| 드롭다운 펼친 목록 | 바탕 `--haru-bg`, 선택 항목 `--haru-accent-soft` |
| 강조색 고르기 | 아래 4절. 기본값 칸에 "기본" 표시 |
| 연결 상태 (Google·Spotify·MCP) | 연결됨: 점 `--haru-accent` + "연결됨" / 끊김: 점 `--haru-text-3` + "연결 안 됨" / 오류: 점 `--haru-danger` + 오류 글 |
| 사용량 숫자 | 숫자 `--haru-text`, 단위 `--haru-text-2`, 비용 한도 80% 넘으면 `--haru-warning` |
| **안전** 묶음 | 설명 상자 바탕 `--haru-warning-soft`, 글 `--haru-text`. 안전 끄기·해제 버튼은 위험 버튼 |
| 기억·배운 표현 "지우기" | 위험 버튼 (보조 모양에 글자만 `--haru-danger`도 가능) |
| 정보(버전) 한 줄 | `--haru-text-3` |
| 키보드 포커스 링 | 2px `--haru-accent-line` (설정 창만. 다른 창은 포커스를 받지 않음) |

### 3.7 트레이 아이콘

트레이는 윈도우의 밝은 테마·어두운 테마 작업 표시줄 둘 다에 놓인다.
- 어두운 작업 표시줄: `--haru-accent`
- 밝은 작업 표시줄: `--haru-accent-deep`
- 음성 포기 상태(트레이에 "음성 다시 켜기"가 보일 때): 아이콘 오른쪽 아래 작은 점 `--haru-warning`

---

## 4. 버튼 세 가지

| 종류 | 바탕 | 글자 | 올리면 | 누르면 |
|---|---|---|---|---|
| 기본 | `--haru-accent` | `--haru-on-accent` | `--haru-accent-hover` | `--haru-accent-press` |
| 보조 | `--haru-raised` | `--haru-text` | `--haru-hover` | `--haru-line` |
| 위험 | `--haru-danger` | `--haru-on-accent` (어두운 글자) | 10% 밝게 | 10% 어둡게 |

- 한 카드에 기본 버튼은 하나만.
- 버튼 안 글자에 흰색을 쓰지 않는다(민트·빨강 위 흰 글자는 대비 부족).

---

## 5. 강조색 바꾸기 (설정 → 모양 → 강조색)

사용자가 강조색을 바꾸면 **`--haru-accent`만 바꾸고** 나머지는 거기서 만든다.

```css
--haru-accent-hover: color-mix(in oklab, var(--haru-accent), white 18%);
--haru-accent-press: color-mix(in oklab, var(--haru-accent), black 14%);
--haru-accent-soft:  color-mix(in srgb, var(--haru-accent) 16%, transparent);
--haru-accent-line:  color-mix(in srgb, var(--haru-accent) 45%, transparent);
```

- `--haru-on-accent`: 강조색의 상대 휘도가 0.4보다 크면 `#0E1614`, 아니면 `#ECF3F0`. JS에서 계산해 넣는다.
- 고를 수 있는 강조색이 경고·위험과 헷갈리지 않게, 주황·빨강 계열(색상각 0°~40°)은 목록에 넣지 않는다.
- 금빛(`--haru-highlight`)과 상태색은 강조색을 바꿔도 그대로다.

---

## 6. 지금 코드에서 바꿀 값

| 지금 | 바꿀 값 | 비고 |
|---|---|---|
| `#f6a5c4` (강조 분홍) | `var(--haru-accent)` | 강조색 기본값도 `#6EE7C8`로 |
| `#f28bb0`, `#ff7eb0`, `#ffb3d0`, `#f0bcd0` (분홍 변형) | `--haru-accent-hover` / `-press` / `-soft` | 쓰임에 맞춰 |
| `#efe6ea` (글자) | `var(--haru-text)` | |
| `#b9a4ae`, `#b9aab2`, `#9a7a8a` (보조 글자) | `var(--haru-text-2)` | |
| `rgb(32 28 34 / 0.82)` (유리 바탕) | `var(--haru-glass)` | 보라기 → 초록빛 검정 |
| `rgb(32 28 34 / 0.94)` (유리 대신) | `var(--haru-glass-solid)` | |
| `#4cc38a`, `rgb(76 195 138 / 20%)` (성공) | `var(--haru-success)`, `var(--haru-accent-soft)` | 성공 = 민트 |
| `#e5485f`, `#b3263e`, `#fff0f2` (위험) | `var(--haru-danger)`, `var(--haru-danger-soft)` | |
| `#e8a317`, `#8a5a00`, `#fff8e6` (경고) | `var(--haru-warning)`, `var(--haru-warning-soft)` | |
| `#2a6fdb`, `rgb(42 111 219 / 35%)` (포커스 파랑) | `var(--haru-accent-line)` | |
| `#f3e6ec`, `#3a2a33`, `#fdf3f7`, `#f7dbe6`, `#fff5f9`, `#2f2a2d` (밝은 말풍선) | 지움 | UI 설계 5.2: 말풍선은 없어짐. 남아 있는 동안만 토큰으로 바꿔 둠 |
| `#fff` (버튼 위 흰 글자 등) | `var(--haru-on-accent)` 또는 `var(--haru-text)` | 민트 위 흰 글자 금지 |

바꾼 뒤 `rg -n '#[0-9a-fA-F]{3,8}\b|rgba?\(' app/src/renderer --glob '*.css'`로 토큰 파일 밖에 남은 색이 없는지 확인한다.

---

## 7. 하지 말 것

- 민트를 제목·굵은 글·아이콘 장식에 칠하기 (강조가 흔해져 버튼이 안 보임)
- 금빛을 한 화면에 두 군데 이상 쓰기, 경고 대신 쓰기
- `--haru-teal`로 글자 쓰기
- 민트·빨강 버튼 위에 흰 글자
- 판·카드 바탕 불투명도를 0.82보다 낮추기 (밝은 배경화면에서 글이 안 읽힘)
- 그라데이션, 네온 빛, 여러 겹 그림자 (유리 위 큰 그림자 하나만)
