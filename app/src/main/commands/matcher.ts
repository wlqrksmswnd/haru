import { parseKoreanNumber } from './koreanNumber'
import { fixMishearing } from './mishearing'
import type { Intent, UiOp } from './types'
import { parseMacroDefinition, splitSteps } from './macroParse'
import { parseRoutine } from '../routine/routineParse'
import { isMailQuery, parseAddEvent, parseScheduleQuery } from '../google/dateParse'
import { parseArrange, parseCloseApp } from './windowParse'
import { parseMedia, parseVolume } from './mediaParse'
import { parseSite } from './sites'
import { parseCalc } from './calc'
import { parseLaterCommand, parseReminder } from '../routine/timeParse'
import { isRecentFiles, parseFind, parseOpenFolder } from './fileParse'
import { parseWatch } from '../watch/watchParse'
import { parseDeleteEvent, parseMoveEvent } from '../google/eventEdit'
import { isTaskQuery, parseAddTask } from '../google/tasks'
import { parseScreenQuestion } from './screenParse'
import { endsAsQuestion, parseChat, parseDictate, parsePress, parseTypeText } from './appInputParse'
import { parseSpotify } from './spotifyParse'

// "음": Whisper often writes a short "응" that way (PC test 2026-12-05)
const YES = /^(응|음|어|네|예|넵|그래|좋아|맞아|웅)(\s*(그래|좋아|해|해줘))?$/
/** "타이머 보여줘", "알림 뭐 있어?" (stage 3.5-4). */
const SHOW_TIMERS = /^(타이머|알림|알람|리마인더)\s*(목록)?\s*(뭐|있|보여|확인|알려)/
/** "타이머 취소해줘", "2번 알림 취소해줘". */
const CANCEL_TIMER = /^(?:(\S+?)\s*번\s*)?(타이머|알림|알람|리마인더)\s*(을|를)?\s*(취소|지워|없애|삭제)/
/** "지켜보는 거 보여줘", "그만 지켜봐", "2번 지켜보기 그만" (stage 3.5-4). */
const SHOW_WATCHES = /^(지금\s*)?지켜\s*보는\s*(거|것|게)\s*(뭐|있|보여|확인|알려)/
const STOP_WATCH = /^(?:(\S+?)\s*번\s*)?(?:(?:그만|이제)\s*지켜\s*봐|지켜\s*보(?:기|는\s*거)?\s*(?:을|를)?\s*(?:그만|멈춰|취소|꺼))/
/** "맡긴 일 어떻게 됐어?", "맡긴 거 그만해줘" (stage 3.5-5). */
const AGENT_JOB = /^(?:아까\s*)?맡긴\s*(?:일|거|것|게)\s*(?:은|는|이|가|을|를)?\s*/
/**
 * "이거 맡아줘. …": the user hands Haru a job now (stage 3.5-5). Only the plain request: "맡길게"
 * talks about one ("치과 일정 잡는 거 너한테 맡길게" is an event), "나중에·이따" is not now, and
 * "맡긴 일" is status or cancel.
 */
export const DELEGATE_CUE = /맡아\s*(?:줘|줄래|주세요|주실래)/
const NOT_NOW = /(나중에|이따|다음에)/
/** Shorter sentences keep their rules ("이 창 맡아줘" is no job to delegate). */
const DELEGATE_MIN_LENGTH = 25

/** A long sentence that hands Haru a job: the rules skip it and the AI must pick delegate. */
export function isDelegateCue(text: string): boolean {
  const t = text.trim()
  return t.length >= DELEGATE_MIN_LENGTH && DELEGATE_CUE.test(t) && !NOT_NOW.test(t)
}
const AGENT_STATUS = /^(?:어떻게\s*(?:됐|되)|다\s*(?:됐|했|끝났)|끝났|뭐\s*하|진행|어디까지|얼마나)/
const AGENT_CANCEL = /^(?:그만|취소|멈춰|중단|꺼)/
/** "루틴 보여줘", "1번 루틴 지워줘" (stage 3.5-4). */
const SHOW_ROUTINES = /^루틴\s*(목록)?\s*(뭐|있|보여|확인|알려)/
const FORGET_ROUTINE = /^(\S+?)\s*번\s*루틴\s*(을|를)?\s*(지워|삭제|없애|취소|그만)/
const MISHEARD = /^(잘못\s*(알아\s*)?들었(어|어요|네|잖아)?|그거\s*아니(야|에요|라고))$/
const LEARNING_STATS = /^(얼마나|뭐|뭘|뭐뭐)\s*배웠(어|어요|니|나)?$/
// "얼마나 빨라?", "귀 상태 어때?", "받아쓰기 상태는 어때?", "잘 들려?" (stage 3.6 ①)
const VOICE_STATS = /^(얼마나\s*빨라(요)?|(귀|받아쓰기)\s*상태\s*(는|가|은|이)?\s*(어때|어떄)(요)?|잘\s*들려(요)?)$/
const IS_GAME = /^(이것도|이거|이건|이것은|얘도|얘)\s*게임(이야|이에요|이다|임|이라고)?$/
const NOT_GAME = /^(이거|이건|이것은|얘는|얘)\s*게임\s*(아니야|아니에요|아냐|아님|아니라고)$/
const GAME_MODE = /^게임\s*모드\s*(켜|꺼|시작|끝|종료|그만)/
const AI_BUDGET = /^(ai|에이아이)\s*(얼마나|얼마|많이)?\s*(썼|쓴|비용)/i
// "기억해" rules (Task E). "기억해: …", "…라고 기억해", "… 기억해 둬", "앞으로 …".
const REMEMBER_LEAD = /^기억해(?:\s*[:：,]\s*|\s+)(.+)$/
const REMEMBER_TAIL = /^(.+?)\s*(?:이?라고|고)\s*기억해(?:\s*(?:줘|둬|놔|줄래))?$/
const REMEMBER_PLAIN = /^(.+?)\s+기억해(?:\s*(?:줘|둬|놔|줄래))?$/
const FROM_NOW = /^앞으로(?:는)?\s+(.+)$/
const SHOW_RULES =
  /^(?:(?:뭐|뭘)\s*기억(?:해|하고|하는)|기억(?:한|하는|해\s*둔)\s*(?:거|것|걸|게|내용|것들)?\s*(?:보여|알려|뭐|말해))/
const FORGET_RULE_N = /^(\S+?)\s*번\s*(?:기억\s*)?(?:잊어|지워|삭제)/
const FORGET_RULE_TEXT =
  /^(.+?)\s*(?:(?:이)?라는\s*거|(?:이)?란\s*거)?\s*(?:(?:기억\s*)?잊어|기억\s*(?:에서\s*)?(?:지워|삭제))/
const SHOW_MACROS = /^(?:묶음|매크로)\s*(?:목록|들)?\s*(?:보여|알려|뭐)/
const FORGET_MACRO = /^(.+?)\s*(?:묶음|매크로)\s*(?:지워|삭제|없애)/
const VS_CODE_OPEN =
  /^(?:vs\s*코드|vscode|브이에스\s*코드|비주얼\s*스튜디오\s*코드)(?:로|에서)\s*(?:(.+?)\s+)?열/i
// The copied text: "복사한 거 보여줘", "클립보드에 있는 거 요약해줘" (stage 3.5-2)
const CLIPBOARD =
  /^(?:지금\s*)?(?:복사한\s*(?:거|것|글|내용)|클립보드(?:에\s*있는\s*(?:거|것|글|내용))?)(?:을|를|은|는|이|가|에|좀)?\s*(.*)$/
const CLIPBOARD_SHOW = /^(?:좀\s*)?(?:보여|뭐|확인|읽어|알려|띄워)/
// The sheet itself (stage 3.6 ③). Whole sentences only: "파일 복사해줘", "처음부터 다시 빌드해줘" are not these
const UI: [RegExp, UiOp][] = [
  [/^(?:글자|글씨)\s*(?:크기\s*)?(?:를|을)?\s*(?:좀\s*)?(?:더\s*)?(?:크게|키워)(?:\s*(?:해|해줘|해줄래|줘|줄래|보여줘))?$/, 'fontBigger'],
  [/^(?:글자|글씨)\s*(?:크기\s*)?(?:를|을)?\s*(?:좀\s*)?(?:더\s*)?(?:작게|줄여)(?:\s*(?:해|해줘|해줄래|줘|줄래|보여줘))?$/, 'fontSmaller'],
  [/^새(?:로운)?\s*대화(?:를)?(?:\s*(?:시작|시작해|시작해줘|시작하자|하자|해줘|열어줘))?$/, 'newChat'],
  [/^처음부터\s*(?:다시\s*)?(?:하자|시작하자|시작해|시작해줘)$/, 'newChat'],
  [/^(?:이거|이것|그거|답|답변|방금\s*(?:거|답))?(?:을|를)?\s*(?:좀\s*)?복사\s*(?:해|해줘|해줄래|해\s*줘|해\s*줄래)$/, 'copyAnswer'],
  [/^(?:이\s*|그\s*)?코드(?:를|만)?\s*(?:좀\s*)?복사\s*(?:해|해줘|해줄래|해\s*줘|해\s*줄래)$/, 'copyCode']
]
const NO = /^(아니|아니요|아니에요|아니야|아냐|아뇨|싫어|취소|취소해|취소해줘|하지\s*마|그만|됐어)$/

function normalize(text: string): string {
  return fixMishearing(
    text
      .trim()
      .replace(/[.?!]+$/, '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/(\d),(?=\d)/g, '$1') // Whisper writes "3,000"
  )
}

type ProjectIntentKind =
  | 'startServer'
  | 'stopServer'
  | 'restartServer'
  | 'showLogs'
  | 'openProject'
  | 'runTests'
  | 'runBuild'
  | 'showTestLogs'
  | 'stopTests'

function withProject<K extends ProjectIntentKind>(
  kind: K,
  project: string | undefined
): Extract<Intent, { kind: K }> {
  const p = project?.trim()
  return (p ? { kind, project: p } : { kind }) as Extract<Intent, { kind: K }>
}

function matchPort(t: string): Intent | null {
  const candidates = [t.match(/(\S+?)\s*번?\s*포트/)?.[1], t.match(/포트\s*(\S+)/)?.[1]]
  let port: number | null = null
  for (const c of candidates) {
    if (c === undefined) continue
    port = parseKoreanNumber(c) ?? parseKoreanNumber(c.replace(/번$/, '')) // "포트 3000번"
    if (port !== null) break
  }
  if (port === null) return null
  return /(꺼|종료|죽|끝|날려)/.test(t) ? { kind: 'killPort', port } : { kind: 'checkPort', port }
}

const ORDINALS: Record<string, number> = {
  첫: 1,
  한: 1,
  두: 2,
  둘: 2,
  세: 3,
  셋: 3,
  네: 4,
  넷: 4,
  다섯: 5,
  여섯: 6
}
const CHOICE = /^(\S+?)\s*번(?:\s*째)?(?:\s*(?:거|꺼|걸로|껄로|으로|로|요|이요|할게|해줘))?$/

/** The whole sentence names a card option: "2번", "이번 거", "두 번째", "첫번째로". */
function matchChoice(t: string): Intent | null {
  const token = t.match(CHOICE)?.[1]
  if (token === undefined) return null
  const n = ORDINALS[token] ?? parseKoreanNumber(token)
  if (n === null || n < 1 || n > 20) return null
  return { kind: 'choose', index: n - 1 }
}

const CONTAINER_DO = /^(?:(?:도커|docker)\s+)?(.+?)\s*컨테이너\s*(?:을|를)?\s*(켜|시작|실행|돌려|꺼|중지|멈춰|정지|종료|내려)/i
const CONTAINER_LIST = /(?:컨테이너|도커|docker).*(?:뭐|뭘|목록|보여|떠\s*있|돌고\s*있|켜져\s*있|리스트|있어|확인)|^(?:도커|docker)\s*(?:컨테이너)?$/i

/** "postgres 컨테이너 켜줘" → start postgres; "컨테이너 뭐 떠 있어?" → list. */
function matchDocker(t: string): Intent | null {
  const m = t.match(CONTAINER_DO)
  if (m && !/^(?:도커|docker)$/i.test(m[1].trim())) {
    const op = /켜|시작|실행|돌려/.test(m[2]) ? 'start' : 'stop'
    return { kind: 'docker', op, name: m[1].trim() }
  }
  return CONTAINER_LIST.test(t) ? { kind: 'docker', op: 'list' } : null
}

/** "기억해" rules: keep, show or forget one. */
function matchRule(t: string): Intent | null {
  if (SHOW_RULES.test(t)) return { kind: 'showRules' }
  const n = t.match(FORGET_RULE_N)?.[1]
  if (n !== undefined) {
    const i = ORDINALS[n] ?? parseKoreanNumber(n)
    if (i !== null && i >= 1 && i <= 100) return { kind: 'forgetRule', index: i - 1 }
  }
  const part = t.match(FORGET_RULE_TEXT)?.[1]?.trim()
  if (part) return { kind: 'forgetRule', text: part }
  const said = (t.match(REMEMBER_LEAD) ?? t.match(REMEMBER_TAIL) ?? t.match(REMEMBER_PLAIN) ?? t.match(FROM_NOW))?.[1]
  const text = said?.trim()
  if (text && !/^(줘|둬|놔|줄래)$/.test(text)) return { kind: 'remember', text }
  return null
}

/** `now`: for event dates ("내일 3시"). */
export function matchIntent(text: string, now: Date = new Date()): Intent | null {
  const t = normalize(text)
  if (!t) return null
  // a long job sentence holds file words, dates, addresses: no rule may take a piece of it (live check E)
  if (isDelegateCue(t)) return null

  if (YES.test(t)) return { kind: 'confirm', yes: true }
  if (NO.test(t)) return { kind: 'confirm', yes: false }
  if (MISHEARD.test(t)) return { kind: 'misheard' }
  if (LEARNING_STATS.test(t)) return { kind: 'learningStats' }
  if (VOICE_STATS.test(t)) return { kind: 'voiceStats' }
  if (IS_GAME.test(t)) return { kind: 'markGame', game: true }
  if (NOT_GAME.test(t)) return { kind: 'markGame', game: false }
  const gameMode = t.match(GAME_MODE)
  if (gameMode) return { kind: 'gameMode', on: /켜|시작/.test(gameMode[1]) }
  if (AI_BUDGET.test(t)) return { kind: 'aiBudget' }
  if (SHOW_MACROS.test(t)) return { kind: 'showMacros' }
  const forgetMacro = t.match(FORGET_MACRO)?.[1]?.trim()
  if (forgetMacro) return { kind: 'forgetMacro', name: forgetMacro.replace(/^['"‘“]|['"’”]$/g, '') }
  const macro = parseMacroDefinition(t)
  if (macro) return { kind: 'defineMacro', ...macro }
  // Routines: a step body like a macro's, so before every command rule
  const routine = parseRoutine(t)
  if (routine) return { kind: 'defineRoutine', days: routine.days, time: routine.time, steps: splitSteps(routine.body) }
  if (SHOW_ROUTINES.test(t)) return { kind: 'showRoutines' }
  const forgetRoutine = t.match(FORGET_ROUTINE)
  if (forgetRoutine) {
    const n = parseKoreanNumber(forgetRoutine[1])
    if (n !== null && n > 0) return { kind: 'forgetRoutine', index: n }
  }
  const rule = matchRule(t)
  if (rule) return rule

  const ui = UI.find(([re]) => re.test(t))
  if (ui) return { kind: 'ui', op: ui[1] }

  const copied = t.match(CLIPBOARD)
  if (copied) {
    const rest = copied[1].trim()
    return rest === '' || CLIPBOARD_SHOW.test(rest)
      ? { kind: 'clipboard', op: 'show' }
      : { kind: 'clipboard', op: 'transform', instruction: t }
  }

  // Timers, before the choice rule ("2번 알림 취소해줘")
  if (SHOW_TIMERS.test(t)) return { kind: 'showTimers' }
  const cancelTimer = t.match(CANCEL_TIMER)
  if (cancelTimer) {
    const n = cancelTimer[1] ? parseKoreanNumber(cancelTimer[1]) : null
    return { kind: 'cancelTimer', index: n !== null && n > 0 ? n : null }
  }

  const agentJob = t.match(AGENT_JOB)
  if (agentJob) {
    const rest = t.slice(agentJob[0].length)
    if (AGENT_STATUS.test(rest)) return { kind: 'agentStatus' }
    if (AGENT_CANCEL.test(rest)) return { kind: 'agentCancel' }
  }

  if (SHOW_WATCHES.test(t)) return { kind: 'showWatches' }
  const stopWatch = t.match(STOP_WATCH)
  if (stopWatch) {
    const n = stopWatch[1] ? parseKoreanNumber(stopWatch[1]) : null
    return { kind: 'stopWatch', index: n !== null && n > 0 ? n : null }
  }

  const choice = matchChoice(t)
  if (choice) return choice

  const calc = parseCalc(t)
  if (calc) return { kind: 'calc', expr: calc.expr, value: 'value' in calc ? calc.value : null }

  // "아침마다 메일 확인해줘": a routine the rules could not read, not a question now (the AI reads it)
  if (/마다/.test(t) && (parseScheduleQuery(t) || isMailQuery(t))) return null
  // Google, before the app rule: "일정 만들어줘" is no app called 일정
  const day = parseScheduleQuery(t)
  if (day) return { kind: 'showSchedule', day }
  if (isMailQuery(t)) return { kind: 'showMail' }
  // To-dos before events: "할 일에 ○○ 추가해줘" is no calendar event
  const task = parseAddTask(t)
  if (task) return { kind: 'addTask', title: task }
  if (isTaskQuery(t)) return { kind: 'showTasks' }
  const move = parseMoveEvent(t, now)
  if (move) return { kind: 'moveEvent', ...move }
  const del = parseDeleteEvent(t, now)
  if (del) return { kind: 'deleteEvent', ...del }
  const ev = parseAddEvent(t, now)
  if (ev) return 'event' in ev ? { kind: 'addEvent', event: ev.event } : null // null: the AI reads the date
  // Reminders after the calendar ("3시에 회의 잡아줘" is an event), before every command rule
  const reminder = parseReminder(t, now)
  if (reminder)
    return 'tooFar' in reminder
      ? { kind: 'setReminder', at: 0, label: '', tooFar: true }
      : { kind: 'setReminder', at: reminder.at, label: reminder.label, ...(reminder.inMs !== undefined ? { inMs: reminder.inMs } : {}) }
  if (parseLaterCommand(t)) return { kind: 'laterCommand' }
  const watch = parseWatch(t)
  if (watch) return { kind: 'watch', spec: watch }

  if (t.includes('포트')) {
    const port = matchPort(t)
    if (port) return port
  }

  // Docker, before the server rule: "레디스 컨테이너 꺼줘" (stage 3.5-2)
  if (/컨테이너|도커|docker/i.test(t)) {
    const docker = matchDocker(t)
    if (docker) return docker
  }

  // "개발 서버" is the dev server, not a project called 개발 (bench 2026-12-06 ②). A project
  // really named 개발 can still be said as "개발 프로젝트 서버 켜줘".
  const server = t.match(/^(?:(.*?)\s*)(?:개발\s*)?서버/)
  if (server) {
    const project = server[1]
    if (/(다시\s*켜|재시작|리스타트)/.test(t)) return withProject('restartServer', project)
    if (/(꺼|종료|중지|멈)/.test(t)) return withProject('stopServer', project)
    // "열어": Whisper writes "서버 켜줘" as "서버 열어줘" (bench 2026-12-05)
    if (/(켜|실행|시작|열어)/.test(t)) {
      const intent = withProject('startServer', project)
      // "서버 다른 걸로 켜줘": ask again instead of using the remembered script
      return /(다른|골라|고를|바꿔)/.test(t) ? { ...intent, reselect: true } : intent
    }
  }

  // Before the server-log rule: "테스트 로그"/"빌드 로그" is the task run's log, not the server's.
  const testLogs = t.match(/^(?:(.*?)\s*)(?:테스트|빌드)\s*로그/)
  if (testLogs) return withProject('showTestLogs', testLogs[1])
  const stopTests = t.match(/^(?:(.*?)\s*)(?:테스트|빌드)\s*(멈|중지|그만|꺼)/)
  if (stopTests) return withProject('stopTests', stopTests[1])
  const runTests = t.match(/^(?:(.*?)\s*)테스트\s*(돌려|해|실행|시작)/)
  if (runTests) return withProject('runTests', runTests[1])
  // Before launchApp, which would read "빌드 실행해줘" as an app called 빌드.
  const build = t.match(/^(?:(.*?)\s*)빌드\s*(해|돌려|실행)/)
  if (build) return withProject('runBuild', build[1])

  const logs = t.match(/^(?:(.*?)\s+)?로그(?:\s*(?:보여|보기|확인|줘|열어)|$)/)
  if (logs) return withProject('showLogs', logs[1]?.replace(/\s*(?:개발\s*)?서버$/, '').replace(/^개발$/, ''))

  // "유튜브 들어가줘", "네이버 사이트 열어줘", "○○ 검색해줘". "유튜브 열어줘" stays an app: the
  // orchestrator opens the site when no such app is installed.
  const site = parseSite(t)
  if (site) return { kind: 'openSite', ...site }

  // Files, after the site rule ("유튜브에서 ○○ 찾아줘") and before apps ("다운로드 열어줘") (stage 3.5-3)
  if (isRecentFiles(t)) return { kind: 'recentFiles' }
  const find = parseFind(t)
  if (find) return { kind: 'findFiles', query: find }
  const folder = parseOpenFolder(t)
  if (folder) return { kind: 'openFolder', ...folder }

  // Typing a reply, after the file rules and before the app rules (stage 3.5-7)
  // "디스코드로 민수한테 …라고 써줘" before typeText, whose "…라고 써줘" would read the whole sentence as text
  const chat = parseChat(t)
  if (chat) return { kind: 'chatMessage', ...chat }
  if (parseDictate(t)) return { kind: 'dictate' }
  const typed = parseTypeText(t)
  if (typed) return { kind: 'typeText', text: typed }

  // Volume and media keys, before windows: "소리 꺼줘" is no app (stage 3.5-2)
  const volume = parseVolume(t)
  if (volume) return { kind: 'volume', ...volume }
  const media = parseMedia(t)
  if (media) return { kind: 'media', op: media }

  // Spotify, after the media keys ("노래 틀어줘", "다음 곡 틀어줘" stay keys) and the site rules
  // (stage 3.5-8). Devices, videos, sites and app names one also 틀다 are left as they were.
  const spotify = parseSpotify(t)
  // a question plays and presses nothing ("이 노래 뭐야?" is the question it is)
  if (spotify && !(spotify.kind !== 'spotifyNow' && endsAsQuestion(text))) return spotify

  // Windows: "크롬 왼쪽, VS Code 오른쪽", "크롬 최대화해줘" (stage 3.5-2)
  const placements = parseArrange(t)
  if (placements) return { kind: 'arrangeWindows', placements }

  // Screen questions, after windows and files and before the app rules: "나이트 라이트 어디서 켜"
  // is no app called "나이트 라이트 어디서" (stage 3.5-6)
  const screen = parseScreenQuestion(t)
  if (screen) return { kind: 'askScreen', question: t, where: screen.where }

  // "스포티파이에서 셔플 켜", "저장 버튼 눌러줘": after the screen questions ("설정 어디서 눌러?" asks,
  // it presses nothing) and before the app rules, which read "켜" as a launch (stage 3.5-7). The
  // question mark is looked for in the text as said: normalize() drops it.
  const press = endsAsQuestion(text) ? null : parsePress(t)
  if (press) return { kind: 'pressControl', ...press }

  // "VS 코드로 (하루) 열어줘": open a project in VS Code; "VS 코드를 열어줘" is the app
  const inCode = t.match(VS_CODE_OPEN)
  if (inCode) return withProject('openProject', inCode[1]?.replace(/\s*프로젝트$/, ''))

  const project = t.match(/^(?:(.+?)\s+)?프로젝트\s*열/)
  if (project) return withProject('openProject', project[1])

  if (/^(클로드|claude)\s*(보여|열어|띄워)/i.test(t)) return { kind: 'showClaude' }

  // "슬랙 꺼줘": the app's windows, like their X button. Servers, tests, ports, game mode were
  // taken above; volume and other things one turns off are no app (parseCloseApp says null).
  const close = parseCloseApp(t)
  if (close) return { kind: 'closeApp', app: close }

  // "열어줘" too: "프로젝트 열어"·"로그 열어"·"클로드 열어" were taken above.
  const app = t.match(/^(.+?)\s*(켜|실행|열어)/)
  if (app) {
    // "크롬을 켜줘": drop the object particle unless that leaves under 2 characters
    const name = app[1].replace(/\s*(?:을|를)$/, '')
    return { kind: 'launchApp', app: name.length >= 2 ? name : app[1] }
  }

  return null
}
