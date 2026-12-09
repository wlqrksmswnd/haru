# 하루 파일 찾기·열기 구현 계획 (3.5단계 3번)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "도쿄 여행 메모 찾아줘"는 Windows Search 색인에서 내용·이름으로 파일을 찾아 카드로 보여 주고 고르면 연다. "다운로드 폴더 열어줘"·"Haru 폴더 열어줘"는 탐색기로 열고, "최근 파일 보여줘"는 최근에 연 파일을 카드로 보여 준다. 자주 하는 말은 AI 없이 처리한다.

**Architecture:** 검색은 2번에서 만든 **상주 PowerShell 도우미**에 `search` 요청을 더해 `ADODB`로 `Search.CollatorDSO`(Windows Search)에 SQL을 보낸다. SQL은 TypeScript의 순수 함수가 만들고(따옴표·특수 문자 제거, 사용자 폴더로 범위 제한), 도우미는 그대로 실행해 줄만 돌려준다. 매처에 파일 규칙을 더하고 Orchestrator가 새 `files` 도구를 부른다. AI에는 파일 낱말이 있을 때만 `file` 도구 묶음을 붙인다.

**Tech Stack:** TypeScript(Electron main, vitest), Windows PowerShell 5.1(상주 도우미, `ADODB.Connection`, `WScript.Shell`), Electron `shell.openPath`·`shell.showItemInFolder`·`app.getPath`.

**Spec:** `docs/superpowers/specs/2026-12-06-haru-general-assistant-design.md` 5절 3번, 6절 "해야 할 말"의 (3) 문장, 2절 예산, 6절 실패 조건, 7절 개인정보.

## 이 계획에서 정한 것 (내 판단, 사용자가 고쳐도 됨)

- **검색은 Windows Search 색인만** 쓴다(색인 안 된 폴더를 직접 훑지 않음: 느리고 디스크를 긁는다). 색인이 꺼져 있거나 서비스가 없으면 "Windows 검색 색인을 쓸 수 없어요"라고 말한다.
- **범위는 사용자 폴더**(`%USERPROFILE%`) 아래만(`SCOPE='file:C:/Users/<이름>'`). 시스템 폴더·다른 드라이브는 이 계획에서 하지 않는다(필요하면 `[추가]`).
- **"○○ 찾아줘"는 파일 찾기**(앞 계획 결정: 웹 검색은 "검색"이라는 말이나 "유튜브에서 ○○ 찾아줘"처럼 사이트를 짚을 때만). "○○ 파일 찾아줘", "○○ 들어간 문서 찾아줘", "○○ 사진 찾아줘"도 같다. 단, 이름이 다른 명령과 겹치면(포트·서버·프로젝트 명령) 기존 규칙이 먼저다.
- **결과 카드는 최대 5개**(이름, 폴더, 수정 날짜), 버튼은 "1번 열기"(=`pick:i`)와 "폴더에서 보기"(`reveal:i`). 한 개뿐이어도 바로 열지 않고 카드로 보여 준다(엉뚱한 파일을 여는 것보다 한 번 보는 게 낫다).
- **실행 파일은 열지 않는다.** `.exe .bat .cmd .ps1 .vbs .js .msi .lnk .url .scr .com .jar .reg .hta` 등은 "열기" 대신 "폴더에서 보기"만 한다("실행 파일이라 폴더만 보여 드려요"). 찾은 문서를 여는 것은 읽기라 묻지 않는다.
- **폴더 열기**: "다운로드/바탕화면/문서/사진/음악/동영상/사용자(홈) 폴더 열어줘"는 알려진 폴더, "○○ 폴더 열어줘"의 ○○가 프로젝트면 그 프로젝트 폴더를 탐색기로(VS Code로 여는 "○○ 열어줘"와 구분), 그 밖은 검색 색인에서 **폴더 이름**으로 찾아 카드. "폴더"라는 말이 없으면 지금처럼 앱 → 사이트 → 프로젝트.
- **최근 파일**: `%APPDATA%\Microsoft\Windows\Recent`의 바로가기를 수정 시각 순으로 읽어(도우미 `lnkTarget`으로 대상), 있는 파일만 8개. 폴더는 뺀다.
- **개인정보**: 파일 **내용은 AI에 보내지 않는다**(검색은 PC 안의 색인이 한다). AI가 필요하면 사용자가 한 말만 보낸다. 기록(`history.jsonl`)에는 검색어·파일 이름 없이 종류만(`text: null`).
- **호출어 없이 들린 말**: 찾기·최근 파일은 화면에 카드만 띄우므로 지금의 "알아듣는 명령" 규칙대로 받는다. 파일 열기는 카드에서 고를 때만 일어난다.
- **말투 학습 대상 아님**(`findFiles`·`recentFiles`의 검색어는 빈칸 하나로 담기 어렵고 기록에 남기지 않는다). `openFolder`는 알려진 폴더·프로젝트 이름이 빈칸이라 배운다.

## Global Constraints

- 브랜치 `feat/files`(main에서). 커밋은 영어 conventional, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 검증: 각 Task 끝에 `app/`에서 `npm test`·`npm run typecheck`·`npx electron-vite build`. `npm run lint`는 기준이 아니다.
- OS 호출은 주입한 `Exec`/`Spawner`/`DesktopHost`로만, 단위 테스트는 실제 PowerShell·Windows Search를 부르지 않는다. 코드 수정은 Edit/Write(셸 heredoc 금지).
- 상주 도우미 스크립트(`HOST_SCRIPT`, `NATIVE_CS`)는 **ASCII만**(PowerShell 5.1이 BOM 없는 `-File`을 ANSI로 읽음). 한글 경로·검색어는 JSON 문자열로만 들어간다.
- AI 예산(설계 2절): AI가 필요한 말은 최근 50번 중앙값 $0.002·6초 이하, 필요 없는 말은 $0. AI가 필요 없는 파일 명령(폴더 열기, 최근 파일)은 1초 안팎, 검색은 색인 응답 포함 2초 안팎.
- 프롬프트 크기(`tests/ai/budget.test.ts`): 기본 29,000자, 모든 묶음 33,000자, **strict 도구 20개 이하**(기본이 이미 16개라 새 묶음 도구는 strict 없이, 값은 `bundleIntent`가 다시 검사), strict 선택 속성 24개.
- 실패 조건(설계 6절): 평가 세트의 기존 문장 점수가 떨어지면 안 된다. 끝에 `EVAL_REPEAT=3 npm run eval`로 기준(계획 `2026-12-06-haru-instant-commands.md` "기록" 3차: 387 중 386, 평균 100%, rule 213/213, learned 24/24, ai 149/150, 한 번 $0.039)과 비교.
- **테스트와 PC 확인은 모두 Claude가 한다**(사용자 결정 2026-12-07). 방법은 앞 계획과 같다: `%APPDATA%\Haru` 백업·해시 비교·되돌림, 가짜 음성(`HARU_VOICE_DIR`, `inbox.txt` 한 줄 = 받아쓴 말), CDP 9333으로 오버레이 글 읽기, 실제 키는 사용자 환경 변수에서 그 프로세스에만. 사용자 것을 건드리지 않는다: 시험 파일은 Claude가 만든 것만 열고 지우고(지울 때는 휴지통), 사용자의 파일은 카드에 보이기만 하고 열지 않는다.

## Review Focus

1. 검색어에 SQL 특수 문자(`'`, `"`, `%`, `*`, `--`, `;`)나 아주 긴 말이 들어오는 것 — 만든 SQL이 깨지거나 범위(`SCOPE`)를 벗어나지 않고, 남는 낱말이 없으면 검색하지 않는다(Task 1 테스트).
2. "찾아줘"가 기존 명령을 가로채는 것 — "유튜브에서 고양이 찾아줘"(사이트 검색), "3000번 포트 찾아줘"(포트 확인 아님이면 기존대로), "블로그 서버 켜줘", "크롬 켜줘"는 지금처럼 동작해야 한다("크롬 찾아줘"는 이름에 크롬이 든 파일 찾기가 된다)(Task 2 테스트, 평가 세트).
3. 찾은 것이 실행 파일·바로가기일 때 — "열기"를 눌러도 실행하지 않고 폴더만 보여 준다(Task 3 테스트).
4. Windows Search가 꺼져 있거나 도우미가 죽은 때 — 5초 안에 "Windows 검색 색인을 쓸 수 없어요"/"파일을 찾지 못했어요"로 끝나고 다음 요청이 다시 된다(Task 1·3 테스트).
5. 카드가 떠 있는 동안 파일이 지워지거나 옮겨진 것 — 고르면 "그 파일이 없어졌어요"(Task 3 테스트).

---

### Task 1: 검색 SQL과 도우미 `search` 요청

**Files:**
- Create: `app/src/main/tools/fileSearch.ts`
- Modify: `app/src/main/tools/desktopHost.ts`(HostRequest·HostReply), `app/src/main/tools/desktopNative.ts`(`HOST_SCRIPT`의 `search` 분기)
- Test: `app/tests/tools/fileSearch.test.ts`, `app/tests/tools/desktopHost.test.ts`

**Interfaces:**
- Produces:
  - `type FileQuery = { words: string[]; kind: 'any' | 'document' | 'picture' | 'music' | 'video' | 'folder' }`
  - `searchSql(q: FileQuery, scope: string, limit = 20): string | null` — 쓸 낱말이 없으면 null.
  - `type FoundFile = { path: string; name: string; folder: string; modified: number; isFolder: boolean }`
  - HostRequest `{ op: 'search'; sql: string }`, HostReply에 `rows?: { path: string; name: string; modified: string; kind: string }[]`.
  - `toFound(rows: HostRows): FoundFile[]` (같은 파일 중복 제거, `modified`는 ms).

- [ ] **Step 1: 실패하는 테스트**

```ts
const scope = 'C:\\Users\\me'
const sql = searchSql({ words: ['도쿄', '여행'], kind: 'any' }, scope)!
expect(sql).toContain("SCOPE='file:C:/Users/me'")
expect(sql).toContain(`CONTAINS(*, '"도쿄*" AND "여행*"')`)
expect(sql).toContain("System.FileName LIKE '%도쿄%'")
expect(sql).toMatch(/^SELECT TOP 20 System\.ItemPathDisplay, System\.ItemNameDisplay, System\.DateModified, System\.Kind FROM SYSTEMINDEX WHERE /)
expect(sql).toContain('ORDER BY System.Search.Rank DESC')
// 특수 문자는 지우고, 남는 게 없으면 null
expect(searchSql({ words: ["it's", 'a"b', '50%', 'x--;'], kind: 'any' }, scope)).toContain(`"its*" AND "ab*" AND "50*" AND "x*"`)
expect(searchSql({ words: ["'", '%', '--'], kind: 'any' }, scope)).toBeNull()
expect(searchSql({ words: [], kind: 'picture' }, scope)).toContain("System.Kind = 'picture'") // 종류만으로도 됨("사진 찾아줘"는 최근 사진)
expect(searchSql({ words: ['보고서'], kind: 'folder' }, scope)).toContain("System.Kind = 'folder'")
// 낱말 6개까지, 한 낱말 40자까지
expect(searchSql({ words: Array(10).fill('가'), kind: 'any' }, scope)!.match(/"가\*"/g)).toHaveLength(6)
// 범위 경로의 작은따옴표도 안전하게
expect(searchSql({ words: ['a'], kind: 'any' }, "C:\\Users\\o'neil")).toContain("SCOPE='file:C:/Users/o''neil'")
```

  `toFound`: `[{path:'C:\\Users\\me\\Documents\\도쿄 여행.txt', name:'도쿄 여행.txt', modified:'2026-12-01T10:00:00Z', kind:'document'}]` → `[{ path, name, folder: 'C:\\Users\\me\\Documents', modified: Date.parse(...), isFolder: false }]`, 같은 `path` 둘은 하나로, `kind`에 `folder`가 있으면 `isFolder: true`.
  `desktopHost.test.ts`: `request({ op: 'search', sql: 'SELECT …' })`가 `{"id":1,"op":"search","sql":"SELECT …"}` 한 줄을 쓰고, 답 `{"id":1,"ok":true,"rows":[…]}`의 `rows`를 그대로 돌려준다.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/tools/fileSearch.test.ts tests/tools/desktopHost.test.ts`, `searchSql` 없음으로 실패.
- [ ] **Step 3: 구현** — 낱말은 `[^\p{L}\p{N}]`를 지우고(유니코드), 빈 낱말 버림, 앞 6개·40자. 내용은 `CONTAINS(*, '"w1*" AND "w2*"')`, 이름은 낱말마다 `System.FileName LIKE '%w%'`를 AND로 묶어 두 조건을 OR. 종류는 `System.Kind = '<kind>'`를 AND(`any`면 없음). 범위 경로는 `\`→`/`, `'`→`''`. `HOST_SCRIPT`의 `search` 분기: `ADODB.Connection`을 처음 한 번 `Provider=Search.CollatorDSO;Extended Properties='Application=Windows';`로 열어 두고(실패하면 `throw 'no index'`), `Recordset`을 읽어 `rows` 배열로. `System.Kind`는 배열이라 `-join ','`. ASCII만.
- [ ] **Step 4: 통과 확인** — 같은 명령, 그다음 전체 `npm test`.
- [ ] **Step 5: 손 확인(Claude)** — node로 `realHostSpawner`를 띄워(앞 계획 Task 1과 같은 방법) `searchSql({ words: ['README'], kind: 'any' }, os.homedir())`를 보내 줄이 돌아오는지, 시간이 몇 ms인지, 서비스가 없을 때의 오류 글을 "기록"에 적는다.
- [ ] **Step 6: 커밋** — `feat(files): search the Windows index through the desktop helper`

### Task 2: 파일 말 읽기(매처)

**Files:**
- Create: `app/src/main/commands/fileParse.ts`
- Modify: `app/src/main/commands/types.ts`(Intent), `app/src/main/ai/types.ts`(ExecIntent), `app/src/main/commands/matcher.ts`
- Test: `app/tests/commands/fileParse.test.ts`, `app/tests/commands/matcher.test.ts`

**Interfaces:**
- Consumes: `FileQuery`(Task 1).
- Produces:
  - Intent `{ kind: 'findFiles'; query: FileQuery }`, `{ kind: 'openFolder'; folder: KnownFolder | null; name: string }`, `{ kind: 'recentFiles' }`.
  - `type KnownFolder = 'downloads' | 'desktop' | 'documents' | 'pictures' | 'music' | 'videos' | 'home'`
  - `parseFind(t: string): FileQuery | null`, `parseOpenFolder(t: string): { folder: KnownFolder | null; name: string } | null`, `isRecentFiles(t: string): boolean`.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(parseFind('도쿄 여행 메모 찾아줘')).toEqual({ words: ['도쿄', '여행', '메모'], kind: 'any' })
expect(parseFind('보고서 파일 좀 찾아 줘')).toEqual({ words: ['보고서'], kind: 'any' })
expect(parseFind('계약서 들어간 문서 찾아줘')).toEqual({ words: ['계약서'], kind: 'document' })
expect(parseFind('제주도 사진 찾아줘')).toEqual({ words: ['제주도'], kind: 'picture' })
expect(parseFind('사진 찾아줘')).toEqual({ words: [], kind: 'picture' })
expect(parseFind('회의록 폴더 찾아줘')).toEqual({ words: ['회의록'], kind: 'folder' })
expect(parseFind("'budget 2026' 찾아줘")).toEqual({ words: ['budget', '2026'], kind: 'any' })
for (const t of ['유튜브에서 고양이 찾아줘', '찾아줘', '파일 찾아줘', '그거 찾아줘', '좀 찾아줘']) expect(parseFind(t)).toBeNull()

expect(parseOpenFolder('다운로드 폴더 열어줘')).toEqual({ folder: 'downloads', name: '다운로드' })
expect(parseOpenFolder('바탕화면 폴더 열어')).toEqual({ folder: 'desktop', name: '바탕화면' })
expect(parseOpenFolder('내 문서 폴더 열어줘')).toEqual({ folder: 'documents', name: '내 문서' })
expect(parseOpenFolder('Haru 폴더 열어줘')).toEqual({ folder: null, name: 'Haru' })
expect(parseOpenFolder('다운로드 열어줘')).toEqual({ folder: 'downloads', name: '다운로드' }) // 알려진 폴더는 "폴더" 없이도
for (const t of ['Haru 열어줘', '크롬 열어줘', '폴더 열어줘']) expect(parseOpenFolder(t)).toBeNull()

for (const t of ['최근 파일 보여줘', '최근에 연 파일', '최근 문서 뭐 있어?']) expect(isRecentFiles(t)).toBe(true)
expect(isRecentFiles('최근 일정 보여줘')).toBe(false)
```

  매처(`matcher.test.ts`): 위 문장이 각 Intent로 읽히고, **바뀌지 않아야 하는 것**: "유튜브에서 고양이 찾아줘" → openSite 검색, "포트 3000 찾아줘"가 지금 읽히던 대로(지금 결과를 먼저 확인해 그대로 기대값으로), "크롬 켜줘" → launchApp, "Haru 열어줘" → 지금처럼(앱 → 사이트 → 프로젝트), "오늘 일정 알려줘" → showSchedule, "블로그 서버 켜줘" → startServer.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — `parseFind`: 끝말 `(?:을|를)?\s*(?:좀\s*)?찾아(?:\s*줘|\s*주세요|\s*봐|\s*줄래)?\??$`. 앞부분에서 따옴표 안 글이 있으면 그것을 낱말로, 없으면 공백으로 나눠 종류 낱말(파일·문서·사진·그림·이미지·음악·노래 파일·동영상·영상 파일·폴더)과 꾸밈말(들어간·있는·관련·에 대한·좀·내)을 빼고 조사(은는이가을를의)를 뗀다. 종류 낱말 → kind(파일/메모=any, 문서=document, 사진·그림·이미지=picture, 음악=music, 동영상=video, 폴더=folder). "유튜브|구글|네이버에서"로 시작하면 null(사이트 몫). 낱말도 종류도 없으면 null. 대명사(이거·그거·저거)뿐이면 null. `parseOpenFolder`: 알려진 폴더 표(다운로드·내려받은 → downloads, 바탕화면·데스크톱 → desktop, 문서·내 문서 → documents, 사진 → pictures, 음악 → music, 동영상·비디오 → videos, 내 폴더·홈 폴더·사용자 폴더 → home)는 "폴더" 없이 "열어줘"만으로, 그 밖은 "○○ 폴더 열어줘"일 때만 `{ folder: null, name }`. 매처 자리: 사이트 규칙 **뒤**, 창·볼륨 규칙 앞, `parseCloseApp`·`launchApp` 앞. `isRecentFiles`: "최근(에)? (연|열었던|쓴|본)? (파일|문서)".
- [ ] **Step 4: 통과 확인**, 전체 `npm test`(평가 세트 `tests/eval` 포함: 기존 문장이 그대로인지).
- [ ] **Step 5: 커밋** — `feat(files): read find, open-folder and recent-file sentences`

### Task 3: 파일 도구와 Orchestrator

**Files:**
- Create: `app/src/main/tools/files.ts`
- Modify: `app/src/main/commands/types.ts`(ActionId `reveal:${number}`), `app/src/main/orchestrator.ts`, `app/src/main/index.ts`, `app/src/main/learn/phrases.ts`(valueOf·intentFor: openFolder만), `app/src/main/learn/macros.ts`(stepLabel), `app/src/main/safety/policy.ts`(실행 파일 확장자 목록을 여기 둠: `isRunnableFile(path)`)
- Test: `app/tests/tools/files.test.ts`, `app/tests/orchestrator.test.ts`, `app/tests/learn/phrases.test.ts`, `app/tests/safety/policy.test.ts`

**Interfaces:**
- Consumes: `searchSql`, `toFound`, `FoundFile`(Task 1), Intent(Task 2), `DesktopHost.request`.
- Produces:
  - `type FileTools = { find(q: FileQuery): Promise<ToolOutcome>; openFolder(folder: KnownFolder | null, name: string): Promise<ToolOutcome>; recent(): Promise<ToolOutcome> }`
  - `createFileTools(deps: { host: Pick<DesktopHost, 'request'>; home: string; knownPath(f: KnownFolder): string; projectPath(name: string): Promise<string | null>; openPath(p: string): Promise<string>; reveal(p: string): void; exists(p: string): boolean; recentDir: string; listRecent(dir: string): Promise<{ path: string; mtime: number }[]>; now(): number }): FileTools`
  - `isRunnableFile(path: string): boolean`(policy.ts).
  - Orchestrator deps `files?: FileTools`.

- [ ] **Step 1: 실패하는 테스트** (`files.test.ts`, 가짜 host·deps)
  - `find({ words: ['도쿄'], kind: 'any' })` → host에 `search` 한 번, 줄 2개 → `{ confirm }` 카드 제목 `"'도쿄' 파일 2개"`, 줄 `{ label: '1', value: '도쿄 여행.txt — Documents · 12/1' }`, 버튼 `pick:0`·`pick:1`(라벨 "1번 열기"…)과 `reveal:0`…(라벨 "1번 폴더"). `choices[0]()` → `openPath('C:\\Users\\me\\Documents\\도쿄 여행.txt')`, 말풍선 "도쿄 여행.txt 열었어요".
  - 결과 0개 → 말풍선 "'도쿄' 파일을 못 찾았어요"와 `miss: true`(다음 단계 AI가 다른 말로 다시 찾을 수 있게).
  - 결과 7개 → 카드 줄 5개, 제목 "… 7개 중 5개".
  - host `{ ok:false, error:'no index' }` → "Windows 검색 색인을 쓸 수 없어요", `timeout`/`exited` → "파일을 찾지 못했어요".
  - 실행 파일(`setup.exe`, `run.ps1`, `x.lnk`)을 고르면 `openPath` 안 부르고 `reveal`, 말풍선 "실행 파일이라 폴더만 보여 드려요".
  - 고를 때 `exists`가 false → "그 파일이 없어졌어요".
  - `openFolder('downloads', '다운로드')` → `openPath(knownPath('downloads'))`, "다운로드 폴더를 열었어요". `openFolder(null, 'Haru')` → `projectPath('Haru')`가 있으면 그 폴더, 없으면 `searchSql({ words: ['Haru'], kind: 'folder' })`로 찾아 카드(0개면 `miss`).
  - `recent()` → `listRecent`의 `.lnk`를 mtime 내림차순, 각각 host `lnkTarget`, 대상이 있는 파일만(`exists` true, 폴더 아님) 8개 카드 "최근 파일", 없으면 "최근 파일이 없어요".
  - `policy.test.ts`: `isRunnableFile('a.EXE')` true, `'b.ps1'`·`'c.lnk'`·`'d.url'`·`'e.bat'` true, `'f.txt'`·`'g.pdf'`·`'h.docx'`·`'폴더'` false.
  - `orchestrator.test.ts`: `findFiles`·`recentFiles`·`openFolder`가 `files` 도구로 가고 AI를 부르지 않는다, 기록은 `{ text: null, by: 'rule', kind: 'findFiles' }`(검색어 없음), 카드의 `reveal:1` 버튼 → `reveal(path)`. `files`가 없으면 "파일을 다룰 수 없어요". `openFolder`는 배운다(`phrases.test.ts`: "블로그 폴더 열어줘" → 키 `project|{} 폴더 열어`), `findFiles`·`recentFiles`는 안 배운다(NOT_LEARNED).
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 날짜는 `M/D`(올해가 아니면 `YYYY/M/D`). 폴더 이름은 `path.basename(folder)`. `reveal:i`는 Orchestrator의 대기 중 확인(`PendingAction`)에 `reveal?: (() => void)[]`를 더해 처리한다(`pick:i`처럼, 다른 것이 화면에 뜨면 같이 버려짐). `index.ts`: `knownPath`는 `app.getPath('downloads'|'desktop'|'documents'|'pictures'|'music'|'videos'|'home')`, `projectPath`는 `context/projects.ts`의 이름 찾기, `openPath`는 `shell.openPath`, `reveal`은 `shell.showItemInFolder`, `listRecent`는 `fs.promises.readdir`+`stat`(`.lnk`만), `recentDir`는 `path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Recent')`. 실행 기록: 파일을 여는 것은 `actions.jsonl`에 남기지 않는다(읽기).
- [ ] **Step 4: 통과 확인**, 전체 `npm test`·typecheck·build.
- [ ] **Step 5: 커밋** — `feat(files): find, open folders and recent files by voice`

### Task 4: AI `file` 도구 묶음

**Files:**
- Modify: `app/src/main/ai/toolBundles.ts`(Bundle에 `file`, 낱말, 도구, `bundleIntent`), `app/src/main/ai/claudeInterpreter.ts`(시스템 프롬프트 11번 줄에 "파일" 더함)
- Test: `app/tests/ai/toolBundles.test.ts`, `app/tests/ai/budget.test.ts`(ALL에 `file`)

**Interfaces:**
- Consumes: Intent(Task 2).
- Produces: 도구 `findFiles { words: string[], kind: enum }`, `openFolder { folder: enum(KnownFolder | 'other'), name: string }`, `recentFiles {}`(모두 strict 아님, 속성 모두 필수). `bundlesFor`의 `file` 낱말: `/파일|문서|폴더|찾아|사진|메모|다운로드|바탕화면|최근/`.

- [ ] **Step 1: 실패하는 테스트**

```ts
expect(bundlesFor('작년에 쓴 제주도 여행 계획 어디 있지')).toEqual([]) // 낱말 없음: AI는 기본 도구만, 질문으로 답할 수 있음
expect(bundlesFor('작년에 쓴 제주도 여행 계획 파일 어디 있지')).toContain('file')
expect(bundleIntent('findFiles', { words: ['제주도', '여행', '계획'], kind: 'document' })).toEqual({ kind: 'intent', intent: { kind: 'findFiles', query: { words: ['제주도', '여행', '계획'], kind: 'document' } } })
expect(bundleIntent('findFiles', { words: 'x', kind: 'any' })).toEqual({ kind: 'unknown' }) // 배열 아님
expect(bundleIntent('findFiles', { words: [], kind: 'any' })).toEqual({ kind: 'unknown' }) // 찾을 것 없음
expect(bundleIntent('findFiles', { words: ['a'], kind: 'exe' })).toEqual({ kind: 'unknown' })
expect(bundleIntent('openFolder', { folder: 'downloads', name: '다운로드' })).toEqual({ kind: 'intent', intent: { kind: 'openFolder', folder: 'downloads', name: '다운로드' } })
expect(bundleIntent('openFolder', { folder: 'other', name: 'Haru' })).toEqual({ kind: 'intent', intent: { kind: 'openFolder', folder: null, name: 'Haru' } })
```

  `budget.test.ts`의 세 검사(크기 33,000, strict 20, 선택 속성 24)가 `file`을 더한 ALL로도 통과.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현** — 낱말은 문자열 10개·각 40자까지만 받고 나머지는 unknown. 도구 설명: findFiles "사용자 PC에서 이름·내용으로 파일을 찾아 카드로 보여 준다(열지 않음). words에는 찾을 낱말만(파일·찾아줘 같은 말은 뺌)".
- [ ] **Step 4: 통과 확인**, 전체.
- [ ] **Step 5: 커밋** — `feat(ai): send the file tools only when the sentence is about files`

### Task 5: 평가 세트·PC 확인(Claude)·문서

**Files:**
- Modify: `app/eval/cases.ts`, `app/eval/harness.ts`(가짜 `files`: 고정 결과 목록, 무엇을 찾았는지 `Action` `{ do: 'findFiles'; words: string; kind }`·`openFolder`·`recentFiles`), `docs/superpowers/plans/done/2026-12-01-haru-core-loop.md`, `CLAUDE.md`, 이 계획 "기록"

- [ ] **Step 1: 평가 문장** — rule: "도쿄 여행 메모 찾아줘"(findFiles 도쿄 여행 메모), "다운로드 폴더 열어줘", "최근 파일 보여줘", "계약서 들어간 문서 찾아줘", "Haru 폴더 열어줘"(openFolder Haru). ai: "작년에 쓴 제주도 여행 계획 파일 어디 있지"(findFiles, 제주도·여행·계획 포함), "내려받은 거 모아 둔 데 열어줘"(openFolder downloads). none: "찾아줘". 기존 문장 그대로. `npx vitest run tests/eval` 통과.
- [ ] **Step 2: 평가** — `EVAL_REPEAT=3 npm run eval`, 기준과 비교해 "기록"에(떨어진 기존 문장은 원인을 고친다).
- [ ] **Step 3: PC 확인(Claude)** — 가짜 음성으로 앱을 띄우고(앞 계획과 같은 방법), Claude가 `%USERPROFILE%\Documents\하루시험-<시각>.txt`(내용에 "하루시험 도쿄 여행 메모 <시각>")를 만든다. 색인이 잡을 때까지 기다린다(최대 10분, 도우미 `search`로 확인, 안 잡히면 그 사실과 색인 상태를 기록). 그다음 "하루시험 찾아줘"(이름), "도쿄 여행 메모 찾아줘"(내용: 카드에 시험 파일이 있는지), 카드에서 시험 파일 "1번 열기"(메모장이 뜨면 **그 창만** 닫음)와 "폴더에서 보기"(탐색기 창은 Claude가 연 것만 닫음), "다운로드 폴더 열어줘"(탐색기 창 하나, 닫음), "최근 파일 보여줘"(카드가 뜨는지만, 사용자 파일은 열지 않음), 실행 파일이 섞인 결과는 단위 테스트로 대신. 각 말의 시간을 기록. 끝나면 시험 파일을 휴지통으로, `%APPDATA%\Haru` 되돌림.
- [ ] **Step 4: 문서** — 로드맵 3.5단계 3번에 결과 `[추가]`, CLAUDE.md(파일 명령, 도우미 `search`, 실행 파일은 폴더만, `file` 묶음) 고치고 커밋. 최종 리뷰를 고친 뒤 main에 합친다(사용자 결정 2026-12-07: 확인 없이 진행).

## 기록

(실행하면서 채운다: Task 1 손 확인 시간, 평가 점수, PC 확인 결과.)

**Task 1 손 확인(2026-12-07, Claude)**: 도우미를 띄워 요청 3개(README·json 검색, 틀린 SQL)를 보내고 끝나기까지 0.75초(C# 컴파일 포함, 연결은 첫 요청에 한 번). 틀린 SQL·색인 서비스 오류는 `no index`. 이 PC의 색인에는 사용자 폴더(바탕 화면·문서)가 없고 `%USERPROFILE%\AppData` 아래 폴더 위주 약 460개뿐이라 README·json은 0건, "Local" 같은 폴더 이름은 이름(LIKE)·내용(CONTAINS)·종류 조건 모두 찾았다. `System.ItemPathDisplay`는 번역된 경로("C:\사용자\…")라 열 수 없어서 `System.ItemUrl`("file:C:/Users/…")을 받아 바꾼다. JS 문자열 안의 `'\'`가 `'`로 바뀌어 경로의 역슬래시가 모두 빠졌던 것을 `[char]92`로 고쳤다(테스트 있음).

**평가(2026-12-07, `EVAL_REPEAT=3`, 137문장)**: 1차 411 중 405(99%) — 새 AI 문장 "내려받은 거 모아 둔 데 열어줘"가 0/3(`file` 묶음 낱말에 "내려받"이 없어 AI에 파일 도구가 안 감). 낱말을 더한 2차: **409/411(평균 100%, 최저 99%)**, rule 228/228, learned 24/24, ai 157/159, AI 오류 0, 중앙값 $0.00021·1,725ms, 한 번 $0.031. 흔들림은 "블로그 프로젝트 열어줘"(기대 '없음', AI가 설명으로 bookdam을 골라 확인 카드, 1/3) 하나로 파일 도구와 상관없다. 기준(387 중 386, 평균 100%)보다 떨어진 기존 문장 없음.

**PC 확인(2026-12-07, Claude, 가짜 음성·키 없이)**: `Documents\하루시험-033601.txt`를 만들었지만 이 PC 색인 범위에 문서 폴더가 없어(문서 범위 0건, 서비스는 실행 중) 색인으로는 안 잡혔다. "하루시험 찾아줘" → 이름 걷기로 카드 1개(약 1.2초), "1번 폴더" → 탐색기에서 그 파일 선택(그 창만 닫음). "다운로드 폴더 열어줘" 0.15초(탐색기 창, 닫음). "최근 파일 보여줘" 0.7초, 8줄 카드(사용자 파일은 열지 않음). "도쿄 여행 메모 찾아줘"(내용) → 색인이 없어 못 찾음: 이때 엉뚱한 후보 카드("서버 켜기/테스트 돌리기")가 뜨던 것을 고쳐 "'도쿄 여행 메모' 파일을 못 찾았어요"(1초). 키가 비어 있으면 첫 AI 시도가 약 40초 걸려 화면이 비어 있었다(키 없는 PC에서만, 기존 동작). "1번 열기"는 메모장이 사용자의 'Haru api.txt' 창에 탭으로 붙을 수 있어 누르지 않았다(로드맵 ⑥). 시험 파일은 휴지통으로, `%APPDATA%\Haru` 되돌림(해시 같음).

**최종 리뷰 고침**: 못 찾은 찾기의 문장이 기록에 남던 것, 색인 범위에서 AppData 빼기, 이름에 낱말이 하나 빠져도 찾기(모든 낱말이 맞는 것이 없을 때), 걷기는 맞는 이름만 stat·폴더 안에서도 시간·개수 확인, 실행 파일 목록(py·pyw·chm·msix·appx 등). 리뷰 뒤 PC 재확인은 하지 않았다(단위 테스트로 대신).
