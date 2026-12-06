import { parseKoreanNumber } from './koreanNumber'
import { fixMishearing } from './mishearing'
import type { Intent } from './types'
import { isMailQuery, parseAddEvent, parseScheduleQuery } from '../google/dateParse'

// "음": Whisper often writes a short "응" that way (PC test 2026-12-05)
const YES = /^(응|음|어|네|예|넵|그래|좋아|맞아|웅)(\s*(그래|좋아|해|해줘))?$/
const MISHEARD = /^(잘못\s*(알아\s*)?들었(어|어요|네|잖아)?|그거\s*아니(야|에요|라고))$/
const LEARNING_STATS = /^(얼마나|뭐|뭘|뭐뭐)\s*배웠(어|어요|니|나)?$/
const IS_GAME = /^(이것도|이거|이건|이것은|얘도|얘)\s*게임(이야|이에요|이다|임|이라고)?$/
const NOT_GAME = /^(이거|이건|이것은|얘는|얘)\s*게임\s*(아니야|아니에요|아냐|아님|아니라고)$/
const GAME_MODE = /^게임\s*모드\s*(켜|꺼|시작|끝|종료|그만)/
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

/** `now`: for event dates ("내일 3시"). */
export function matchIntent(text: string, now: Date = new Date()): Intent | null {
  const t = normalize(text)
  if (!t) return null

  if (YES.test(t)) return { kind: 'confirm', yes: true }
  if (NO.test(t)) return { kind: 'confirm', yes: false }
  if (MISHEARD.test(t)) return { kind: 'misheard' }
  if (LEARNING_STATS.test(t)) return { kind: 'learningStats' }
  if (IS_GAME.test(t)) return { kind: 'markGame', game: true }
  if (NOT_GAME.test(t)) return { kind: 'markGame', game: false }
  const gameMode = t.match(GAME_MODE)
  if (gameMode) return { kind: 'gameMode', on: /켜|시작/.test(gameMode[1]) }

  const choice = matchChoice(t)
  if (choice) return choice

  // Google, before the app rule: "일정 만들어줘" is no app called 일정
  const day = parseScheduleQuery(t)
  if (day) return { kind: 'showSchedule', day }
  if (isMailQuery(t)) return { kind: 'showMail' }
  const ev = parseAddEvent(t, now)
  if (ev) return 'event' in ev ? { kind: 'addEvent', event: ev.event } : null // null: the AI reads the date

  if (t.includes('포트')) {
    const port = matchPort(t)
    if (port) return port
  }

  const server = t.match(/^(?:(.*?)\s*)서버/)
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
  if (logs) return withProject('showLogs', logs[1]?.replace(/\s*서버$/, ''))

  const project = t.match(/^(?:(.+?)\s+)?프로젝트\s*열/)
  if (project) return withProject('openProject', project[1])

  if (/^(클로드|claude)\s*(보여|열어|띄워)/i.test(t)) return { kind: 'showClaude' }

  // "열어줘" too: "프로젝트 열어"·"로그 열어"·"클로드 열어" were taken above.
  const app = t.match(/^(.+?)\s*(켜|실행|열어)/)
  if (app) return { kind: 'launchApp', app: app[1] }

  return null
}
