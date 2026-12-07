import { parseKoreanNumber } from '../commands/koreanNumber'
import { readDate, readTime } from '../google/dateParse'

/** "10분 뒤에 라면 알려줘", "3시에 회의 알려줘", "30초 타이머" (rules; the AI reads the rest). */

/** A reminder further away than this is a calendar event, not a timer. */
export const REMINDER_MAX_MS = 7 * 24 * 3_600_000
const LABEL_MAX = 30

const KEYWORD = /(알려|깨워|알람|타이머|알림)/
const N = '(\\d+|열한|열두|다섯|여섯|일곱|여덟|아홉|스무|서른|열|한|두|세|네|[일이삼사오육칠팔구십백]+)'
const NATIVE: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12, 스무: 20, 서른: 30
}
const PIECE = `${N}\\s*(시간|분|초)(\\s*반)?`
// "30분 뒤로 미뤄줘" moves something; its 뒤 is not "after 30 minutes"
const DURATION = new RegExp(`((?:${PIECE}\\s*)+)(뒤|후|있다가)?(?!로)\\s*(에)?`)
const FILLER = new Set(['좀', '꼭', '다시', '그때', '나한테', '나에게', '저한테', '저에게', '에', '에는'])

const num = (s: string): number | null => NATIVE[s] ?? parseKoreanNumber(s)

function normalize(text: string): string {
  return text.trim().replace(/[.?!~]+$/, '').trim().replace(/\s+/g, ' ')
}

/** "1시간 반" → 5,400,000 ms; null when a number cannot be read. */
function durationMs(pieces: string): number | null {
  let ms = 0
  for (const m of pieces.matchAll(new RegExp(PIECE, 'g'))) {
    const n = num(m[1])
    if (n === null) return null
    const unit = m[2] === '시간' ? 3_600_000 : m[2] === '분' ? 60_000 : 1_000
    ms += n * unit + (m[3] ? unit / 2 : 0)
  }
  return ms
}

/** A relative time ("10분 뒤에"), when it counts: with 뒤/후, or for a timer. */
function takeDuration(t: string, timer: boolean): { ms: number; rest: string } | null {
  const m = t.match(DURATION)
  if (!m || (!m[5] && !timer)) return null
  const ms = durationMs(m[1])
  if (ms === null || ms <= 0) return null
  return { ms, rest: t.replace(m[0], ' ') }
}

/** What to remind of: the words before the keyword, "약 먹으라고" → "약 먹기". */
function labelOf(rest: string): string {
  const k = rest.search(KEYWORD)
  const words = (k >= 0 ? rest.slice(0, k) : rest).split(' ').filter((w) => w !== '' && !FILLER.has(w))
  if (words.length === 0) return ''
  const last = words.length - 1
  if (/라고$/.test(words[last])) words[last] = words[last].replace(/(으)?라고$/, '') + '기'
  else words[last] = words[last].replace(/(을|를)$/, '')
  words[0] = words[0].replace(/^에\s*/, '')
  return words.join(' ').trim().slice(0, LABEL_MAX)
}

export function parseReminder(
  text: string,
  now: Date
): { at: number; label: string; inMs?: number } | { tooFar: true } | null {
  const t = normalize(text)
  if (!KEYWORD.test(t)) return null
  const timer = /(타이머|알람)/.test(t)
  const rel = takeDuration(t, timer)
  if (rel) return { at: now.getTime() + rel.ms, label: labelOf(rel.rest), inMs: rel.ms }
  // a clock time is a reminder's when it ends in 에 ("3시에"), or with a wake-up/alarm word:
  // "서울 3시 날씨 알려줘" asks about the weather at 3
  if (!/(시|분|반|정각)\s*에(\s|$)/.test(t) && !/(깨워|알람|타이머)/.test(t)) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const d = readDate(t, today)
  const tm = readTime(d.rest)
  if (!tm.time || d.bad || tm.bad) return null
  const base = d.date ?? today
  let at = new Date(base.getFullYear(), base.getMonth(), base.getDate(), tm.time.h, tm.time.m).getTime()
  if (at <= now.getTime()) {
    if (d.date) return null // "오늘 9시에" said after 9
    at = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, tm.time.h, tm.time.m).getTime()
  }
  if (at - now.getTime() > REMINDER_MAX_MS) return { tooFar: true }
  return { at, label: labelOf(tm.rest) }
}

/**
 * A routine step "물 마시라고 알려줘" (no time: the routine's time is the time): the label, or
 * null. Only for routine steps — on its own "○○ 알려줘" is usually a question.
 */
export function parseNotice(text: string): { label: string } | null {
  const t = normalize(text)
  if (!/(으)?라고\s*(알려|말해)\s*(줘|주세요|줄래)?$/.test(t)) return null
  const label = labelOf(t.replace(/말해/, '알려'))
  return label ? { label } : null
}

/** "10분 뒤에 서버 켜줘": a command for later, which Haru cannot do yet (it must not run now). */
export function parseLaterCommand(text: string): boolean {
  const t = normalize(text)
  return !KEYWORD.test(t) && takeDuration(t, false) !== null
}

/** "1시간 반", "30분" alone → minutes; null when it is not only a duration. */
export function readDurationMinutes(text: string): number | null {
  const t = normalize(text)
  if (!new RegExp(`^(?:${PIECE}\\s*)+$`).test(t)) return null
  const ms = durationMs(t)
  return ms === null || ms <= 0 ? null : Math.round(ms / 60_000)
}
