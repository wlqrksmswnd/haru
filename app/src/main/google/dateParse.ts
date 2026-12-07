import { parseKoreanNumber } from '../commands/koreanNumber'
import type { NewEvent } from './calendar'

/** Rule-based reading of "내일 오후 3시에 치과 일정 잡아줘". What it cannot read goes to the AI. */

const ADD_VERB = /(잡아|추가|저장|넣어|등록|만들어)/
const EVENT_WORD = /(일정|약속|회의|마감|할\s*일|스케줄|미팅)/
/** Date words the rules do not handle: left in the title, they mean "ask the AI". */
const UNREAD_DATE =
  /((다음|이번|다다음|지난)\s*(주|달)|째|주말|월말|말일|월초|연말|연초|새해|크리스마스|성탄절|이브|설날|추석|명절|연휴|어린이날|어버이날|광복절|개천절|한글날|신정)/
const SINO = '[일이삼사오육칠팔구십]'
const NUM = `(\\d{1,2}|${SINO}{1,4})`
const NATIVE_HOURS: Record<string, number> = {
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
  열한: 11,
  열두: 12
}
const HOUR = `(\\d{1,2}|열한|열두|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|${SINO}{1,3})`
const WEEKDAYS = '월화수목금토일'

const pad = (n: number): string => String(n).padStart(2, '0')
const fmt = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const num = (s: string): number | null => parseKoreanNumber(s.replace(/\s+/g, ''))

function normalize(text: string): string {
  return text
    .trim()
    .replace(/[.?!~]+$/, '')
    .trim()
    .replace(/\s+/g, ' ')
}

/** A real date (2월 30일 is not), or null. */
function makeDate(y: number, m: number, d: number): Date | null {
  const date = new Date(y, m - 1, d)
  return date.getMonth() === m - 1 && date.getDate() === d ? date : null
}

type Found = { date: Date | null; bad: boolean; rest: string }

/** Takes the first date phrase out of `t`. */
function takeDate(t: string, today: Date): Found {
  const y = today.getFullYear()
  const rel = t.match(/(오늘|내일|모레|글피)/)
  if (rel) {
    const add = { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[rel[1] as '오늘']
    const date = new Date(y, today.getMonth(), today.getDate() + add)
    return { date, bad: false, rest: t.replace(rel[0], ' ') }
  }
  const md = t.match(new RegExp(`${NUM}\\s*월\\s*(\\d{1,2}|${SINO}{1,5})일`))
  if (md) {
    const m = num(md[1])
    const d = num(md[2])
    const rest = t.replace(md[0], ' ')
    if (m === null || d === null) return { date: null, bad: true, rest }
    let date = makeDate(y, m, d)
    if (date && date < today) date = makeDate(y + 1, m, d)
    return { date, bad: date === null, rest }
  }
  const wd = t.match(new RegExp(`((?:다다음|다음|이번)\\s*주\\s*)?([${WEEKDAYS}])요일`))
  if (wd) {
    const idx = WEEKDAYS.indexOf(wd[2]) // 0 = Monday
    const sinceMonday = (today.getDay() + 6) % 7
    const monday = new Date(y, today.getMonth(), today.getDate() - sinceMonday)
    const weeks = /다다음/.test(wd[1] ?? '') ? 2 : /다음/.test(wd[1] ?? '') ? 1 : 0
    let date = new Date(y, monday.getMonth(), monday.getDate() + weeks * 7 + idx)
    if (date < today) date = new Date(y, date.getMonth(), date.getDate() + 7)
    return { date, bad: false, rest: t.replace(wd[0], ' ') }
  }
  const dOnly = t.match(new RegExp(`(?:^|\\s)(\\d{1,2}|${SINO}{1,4})\\s*일(?=\\s|에|$)`))
  if (dOnly) {
    const d = num(dOnly[1])
    const rest = t.replace(dOnly[0], ' ')
    if (d === null) return { date: null, bad: true, rest }
    let date = makeDate(y, today.getMonth() + 1, d)
    if (date && date < today) {
      const next = new Date(y, today.getMonth() + 1, 1)
      date = makeDate(next.getFullYear(), next.getMonth() + 1, d)
    }
    return { date, bad: date === null, rest }
  }
  return { date: null, bad: false, rest: t }
}

type Time = { h: number; m: number } | null

/** Takes the first time phrase out of `t`; `bad` when one was there but made no sense. */
function takeTime(t: string): { time: Time; bad: boolean; rest: string } {
  const colon = t.match(/(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\d{1,2}):(\d{2})/)
  const word = t.match(
    new RegExp(
      `(오전|오후|아침|낮|저녁|밤|새벽)?\\s*${HOUR}\\s*시(?:\\s*(\\d{1,2}|${SINO}{1,3})\\s*분|\\s*(반))?`
    )
  )
  let period: string | undefined
  let h: number | null
  let m: number
  let matched: string
  if (colon) {
    ;[matched, period] = [colon[0], colon[1]]
    h = Number(colon[2])
    m = Number(colon[3])
  } else if (word) {
    ;[matched, period] = [word[0], word[1]]
    h = NATIVE_HOURS[word[2]] ?? num(word[2])
    m = word[4] ? 30 : word[3] ? (num(word[3]) ?? -1) : 0
  } else {
    return { time: null, bad: false, rest: t }
  }
  const rest = t.replace(matched, ' ')
  if (h === null || h > 24 || m < 0 || m > 59) return { time: null, bad: true, rest }
  if (period === '오후' || period === '저녁' || period === '밤') {
    if (h < 12) h += 12
  } else if (period === '오전' || period === '아침' || period === '새벽') {
    if (h === 12) h = 0
  } else if (period === '낮') {
    if (h <= 6) h += 12
  } else if (!colon && h >= 1 && h <= 6) {
    h += 12 // "3시 치과": afternoon is far more likely (the card shows it before saving)
  }
  if (h === 24) h = 0
  return { time: { h, m }, bad: false, rest }
}

/** The same date and time readers, for reminders, routines and moving events. */
export { takeDate as readDate, takeTime as readTime }

function titleOf(rest: string): string {
  return rest
    .replace(new RegExp(`\\s*\\S*${ADD_VERB.source}.*$`), '') // the verb and everything after
    .replace(/(일정|약속|스케줄)(을|를|으로|로|에)?/g, ' ')
    .split(' ')
    .filter((w) => w !== '' && !/^(에|에다|에다가|로|으로|을|를)$/.test(w))
    .join(' ')
    .replace(/(을|를)$/, '')
    .trim()
}

/** null: not an add-event sentence. needsAi: an add-event sentence the rules cannot read. */
export function parseAddEvent(
  text: string,
  now: Date
): { event: NewEvent } | { needsAi: true } | null {
  // a web address or an IP is no date or time ("127.0.0.1:47616" is not 1:47, live check E)
  const t = normalize(text)
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/g, ' ')
  if (!ADD_VERB.test(t)) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const d = takeDate(t, today)
  const tm = takeTime(d.rest)
  const hasDateWords = d.date !== null || d.bad || tm.time !== null || tm.bad
  if (!hasDateWords && !EVENT_WORD.test(t)) return null
  const ai = { needsAi: true as const }
  if (d.bad || tm.bad) return ai
  const title = titleOf(tm.rest)
  if (title === '' || UNREAD_DATE.test(title)) return ai
  let date = d.date
  if (!date) {
    if (!tm.time) return ai
    date = today
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), tm.time.h, tm.time.m)
    if (at <= now) date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  }
  const time = tm.time ? `${pad(tm.time.h)}:${pad(tm.time.m)}` : ''
  return { event: { title: title.slice(0, 60), date: fmt(date), time } }
}

/** "오늘 일정 알려줘" → today; "내일 스케줄" → tomorrow; "일정 요약해줘" → today. */
export function parseScheduleQuery(text: string): 'today' | 'tomorrow' | null {
  const t = normalize(text)
  if (ADD_VERB.test(t)) return null
  // "일정 요약해줘" (a routine's step) is today; a bare "일정" is not a question
  const m = t.match(/^(?:(오늘|내일)\s*)?(일정|스케줄)(\s*(알려|뭐|있|보여|확인|말해|요약|정리).*)?$/)
  if (!m || (!m[1] && !m[3])) return null
  return m[1] === '내일' ? 'tomorrow' : 'today'
}

/** "메일 온 거 있어?", "안 읽은 메일 보여줘". Not "메일 앱 켜줘" (an app). */
export function isMailQuery(text: string): boolean {
  const t = normalize(text)
  if (!/(메일|이메일)/.test(t) || /(켜|실행|열어|앱)/.test(t)) return false
  return /(왔|온|있|보여|확인|알려|읽)/.test(t)
}
