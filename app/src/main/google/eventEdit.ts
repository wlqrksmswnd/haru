import type { CalEvent } from './calendar'
import { readDate, readTime } from './dateParse'
import { readDurationMinutes } from '../routine/timeParse'

/**
 * "치과 일정 4시로 옮겨줘", "내일 치과 약속 취소해줘" (stage 3.5-4): which events (by title
 * words) and, for a move, where to. The tools ask before changing anything.
 */

const MOVE = /^(.*?)\s*(?:으로|로)\s*(?:옮겨|바꿔|변경해|미뤄|당겨)\s*(?:줘|주세요|줄래)?$/
const DELETE = /^(.*?)\s*(?:을|를)?\s*(?:지워|삭제해|취소해|없애)\s*(?:줘|주세요|줄래)?$/
const EVENT_WORD = /(일정|약속|회의|미팅|스케줄)/
/** Words that only say "an event": not looked for in titles. */
const GENERIC = /^(일정|약속|스케줄)$/
const POINTING = /^(그|이|저|그거|이거|저거)$/

const pad = (n: number): string => String(n).padStart(2, '0')
const fmtDay = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function normalize(text: string): string {
  return text.trim().replace(/[.?!~]+$/, '').trim().replace(/\s+/g, ' ')
}

/** The day said with the title ("내일 회의"), as "YYYY-MM-DD", or undefined. */
function dayIn(t: string, today: Date): string | undefined {
  const d = readDate(t, today)
  return d.date && !d.bad ? fmtDay(d.date) : undefined
}

/** The title words: dates and times dropped ("내일" is no title), particles and "일정" too. */
function titleWords(t: string, today: Date): string[] {
  let rest = t
  for (let i = 0; i < 3; i++) {
    const d = readDate(rest, today)
    if (!d.date && !d.bad) break
    rest = d.rest
  }
  for (let i = 0; i < 3; i++) {
    const tm = readTime(rest)
    if (!tm.time && !tm.bad) break
    rest = tm.rest
  }
  return rest
    .split(' ')
    .map((w) => w.replace(/(을|를)$/, ''))
    .filter((w) => w !== '' && !GENERIC.test(w) && !POINTING.test(w))
}

/** "회의 30분 뒤로 미뤄줘", "치과 약속 하루 미뤄줘", "회의 1시간 앞으로 당겨줘": a shift. */
const SHIFT =
  /^(.+?)\s+(하루|이틀|사흘|(?:(?:\d+|[가-힣]{1,2})\s*(?:시간|분)(?:\s*반)?\s*)+?)\s*(?:(뒤|후|늦게)|(앞|전|일찍))?\s*(으로|로)?\s*(미뤄|당겨)\s*(?:줘|주세요|줄래)?$/
const DAYS: Record<string, number> = { 하루: 1, 이틀: 2, 사흘: 3 }

function parseShift(t: string, today: Date): { words: string[]; shiftMinutes: number; on?: string } | null {
  const m = t.match(SHIFT)
  if (!m) return null
  // "4시 30분으로 미뤄줘" names the new time; a shift says which way ("30분 뒤로") or has no 로
  if (m[5] !== undefined && m[3] === undefined && m[4] === undefined) return null
  const minutes = DAYS[m[2]] ? DAYS[m[2]] * 1440 : readDurationMinutes(m[2])
  if (!minutes) return null
  const words = titleWords(m[1], today)
  if (words.length === 0) return null
  const back = m[4] !== undefined || (m[3] === undefined && m[6] === '당겨')
  const on = dayIn(m[1], today)
  return { words, shiftMinutes: back ? -minutes : minutes, ...(on ? { on } : {}) }
}

export function parseMoveEvent(
  text: string,
  now: Date
):
  | { words: string[]; date: string | null; time: string | null; shiftMinutes?: number; on?: string }
  | null {
  const t = normalize(text)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const shift = parseShift(t, today)
  if (shift) return { words: shift.words, date: null, time: null, shiftMinutes: shift.shiftMinutes, ...(shift.on ? { on: shift.on } : {}) }
  const m = t.match(MOVE)
  if (!m) return null
  const head = m[1].split(' ')
  // The destination: the longest run of words at the end that is only a date and/or a time
  let best: { k: number; date: Date | null; time: { h: number; m: number } | null } | null = null
  for (let k = 1; k <= head.length; k++) {
    const tail = head.slice(-k).join(' ')
    const d = readDate(tail, today)
    if (d.bad) continue
    const tm = readTime(d.rest)
    if (tm.bad || tm.rest.trim() !== '' || (!d.date && !tm.time)) continue
    best = { k, date: d.date, time: tm.time }
  }
  if (!best) return null
  const titlePart = head.slice(0, head.length - best.k).join(' ')
  const words = titleWords(titlePart, today)
  if (words.length === 0) return null
  const on = dayIn(titlePart, today)
  return {
    words,
    date: best.date ? fmtDay(best.date) : null,
    time: best.time ? `${pad(best.time.h)}:${pad(best.time.m)}` : null,
    ...(on ? { on } : {})
  }
}

export function parseDeleteEvent(text: string, now: Date = new Date()): { words: string[]; on?: string } | null {
  const m = normalize(text).match(DELETE)
  if (!m || !EVENT_WORD.test(m[1])) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const words = titleWords(m[1], today)
  const on = dayIn(m[1], today)
  return words.length ? { words, ...(on ? { on } : {}) } : null
}

const squash = (s: string): string => s.replace(/\s+/g, '').toLowerCase()

/** The events whose title holds every word (spaces and case ignored). */
export function matchEvents(events: CalEvent[], words: string[]): CalEvent[] {
  const want = words.map(squash).filter((w) => w !== '')
  if (want.length === 0) return []
  return events.filter((e) => {
    const title = squash(e.title)
    return want.every((w) => title.includes(w))
  })
}
