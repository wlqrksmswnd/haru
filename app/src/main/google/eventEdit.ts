import type { CalEvent } from './calendar'
import { readDate, readTime } from './dateParse'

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

export function parseMoveEvent(
  text: string,
  now: Date
): { words: string[]; date: string | null; time: string | null } | null {
  const m = normalize(text).match(MOVE)
  if (!m) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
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
  const words = titleWords(head.slice(0, head.length - best.k).join(' '), today)
  if (words.length === 0) return null
  return {
    words,
    date: best.date ? fmtDay(best.date) : null,
    time: best.time ? `${pad(best.time.h)}:${pad(best.time.m)}` : null
  }
}

export function parseDeleteEvent(text: string, now: Date = new Date()): { words: string[] } | null {
  const m = normalize(text).match(DELETE)
  if (!m || !EVENT_WORD.test(m[1])) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const words = titleWords(m[1], today)
  return words.length ? { words } : null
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
