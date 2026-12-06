import type { Place, Placement, ScreenWord } from './types'

/**
 * Window sentences (stage 3.5-2): "크롬 왼쪽, VS Code 오른쪽", "코드는 큰 화면에, 크롬이랑 터미널은
 * 노트북 화면에", "크롬 최대화해줘", "슬랙 꺼줘". Names first, then a screen and/or a place, then
 * only a few verbs: anything else is not a window sentence (null), so "왼쪽 깜빡이 켜줘" stays
 * with the other rules.
 */
const SCREEN_WORDS: [RegExp, ScreenWord][] = [
  [/^큰$/, 'big'],
  [/^노트북$/, 'laptop'],
  [/^(?:메인|주)$/, 'main'],
  [/^(?:다른|두\s*번째)$/, 'other'],
  [/^왼쪽$/, 'left'],
  [/^오른쪽$/, 'right']
]
const PLACE_WORDS: [RegExp, Place][] = [
  [/^(?:왼쪽|왼편|좌측)$/, 'left'],
  [/^(?:오른쪽|오른편|우측)$/, 'right'],
  [/^(?:위쪽|위)$/, 'top'],
  [/^(?:아래쪽|아래)$/, 'bottom'],
  [/^(?:최대화|전체\s*화면|전체|꽉\s*차게|꽉)$/, 'full'],
  [/^최소화$/, 'min'],
  [/^(?:앞으로|맨\s*앞으로|맨\s*앞)$/, 'front']
]

const SCREEN = '(큰|노트북|메인|주|다른|두\\s*번째|왼쪽|오른쪽)\\s*(?:화면|모니터)(?:에서|에|으로|로)?'
const PLACE =
  '(왼쪽|왼편|좌측|오른쪽|오른편|우측|위쪽|위|아래쪽|아래|최대화|전체\\s*화면|전체|꽉\\s*차게|꽉|최소화|맨\\s*앞으로|맨\\s*앞|앞으로)(?:에|으로|로)?'
const VERB =
  '(?:옮겨|보내|놔|놓아|둬|두|가져와|가져다\\s*줘|띄워|해|붙여|채워|맞춰|배치해|정렬해)?(?:\\s*(?:줘|주세요|줄래|봐|요))?'
const CLAUSE = new RegExp(`^(.+?)\\s*(?:${SCREEN})?\\s*(?:${PLACE})?\\s*${VERB}$`)

/** Words that are never an app: volume and media ("소리 크게"), and other commands' subjects. */
const NOT_AN_APP = /^(?:볼륨|소리|음량|노래|음악|곡|영상|동영상|화면|모니터|서버|포트|테스트|빌드|로그|컨테이너|도커|이거|그거|저거|이것|그것|저것)$/

/** An app name is a few words ("Visual Studio Code"); a longer phrase is a sentence for the AI. */
const MAX_NAME_WORDS = 3
const tooLong = (name: string): boolean => name.split(/\s+/).length > MAX_NAME_WORDS

const lookup = <T>(table: [RegExp, T][], word: string | undefined): T | null => {
  if (word === undefined) return null
  for (const [re, v] of table) if (re.test(word)) return v
  return null
}

/** "크롬이랑 터미널은" → [크롬, 터미널]; "크롬 창을" → [크롬]. */
function splitNames(text: string): string[] | null {
  const names = text
    .split(/(?:이랑|랑|하고|과|와)\s+/)
    .map((n) =>
      n
        .trim()
        .replace(/(?:은|는|을|를)$/, '')
        .replace(/\s*창$/, '')
        .trim()
    )
  if (names.some((n) => n === '' || NOT_AN_APP.test(n) || tooLong(n))) return null
  return names
}

type Clause = { names: string[]; screen: ScreenWord | null; place: Place | null }

function readClause(text: string): Clause | null {
  const m = text.trim().match(CLAUSE)
  if (!m) return null
  const names = splitNames(m[1])
  if (!names) return null
  return { names, screen: lookup(SCREEN_WORDS, m[2]), place: lookup(PLACE_WORDS, m[3]) }
}

export function parseArrange(t: string): Placement[] | null {
  const parts = t
    .split(/\s*(?:,|그리고)\s*/)
    .map((p) => p.trim())
    .filter((p) => p !== '')
  if (parts.length === 0) return null
  const out: Placement[] = []
  // "크롬, 터미널, 코드 노트북 화면에": names alone wait for the clause that places them
  let carried: string[] = []
  for (const part of parts) {
    const c = readClause(part)
    if (!c) return null
    const names = [...carried, ...c.names]
    if (!c.place && !c.screen) {
      // only a bare name may wait (one word or so, no verb)
      if (c.names.length !== 1 || /\s\S+\s/.test(part)) return null
      carried = names
      continue
    }
    carried = []
    const screen = c.screen ?? 'current'
    if (c.place) {
      for (const app of names) out.push({ app, place: c.place, screen })
    } else if (names.length === 2) {
      out.push({ app: names[0], place: 'left', screen }, { app: names[1], place: 'right', screen })
    } else {
      for (const app of names) out.push({ app, place: 'full', screen })
    }
  }
  if (carried.length > 0 || out.length === 0) return null
  return out
}

const CLOSE = /^(.+?)\s*(?:을|를)?\s*(?:꺼|닫아|종료해|종료)(?:\s*(?:버려|줘|주세요|줄래|봐|라|요))*$/
/** Things one turns off that are not app windows: other rules, the AI or nothing. */
const NOT_CLOSABLE =
  /(?:서버|포트|테스트|빌드|게임\s*모드|모드|소리|볼륨|음량|음악|노래|곡|컨테이너|도커|docker|컴퓨터|피시|pc|화면|모니터|알림|불|와이파이|블루투스|음소거)$/i

/** "모두 꺼줘", "이 창 닫아줘", "탭 닫아줘": no app name; closing every window titled 모두 is wrong. */
const GENERIC = /^(?:다|모두|전부|전체|탭|이|그|저|지금|여기|이번)$/

/** "슬랙 꺼줘" → 슬랙; null for "서버 꺼줘", "소리 꺼줘" and other things that are no window. */
export function parseCloseApp(t: string): string | null {
  const m = t.trim().match(CLOSE)
  if (!m) return null
  const name = m[1]
    .trim()
    .replace(/\s*창$/, '')
    .trim()
  if (name === '' || NOT_CLOSABLE.test(name) || NOT_AN_APP.test(name) || GENERIC.test(name) || tooLong(name)) return null
  if (/\d/.test(name) && /^\S*\d+\s*번?$/.test(name)) return null // "3000번 꺼줘" is a port
  return name
}
