import { readTime } from '../google/dateParse'

/**
 * "평일 8시마다 일정 요약해줘", "월수금 7시마다 크롬 켜줘", "매일 아침 9시에 메일 확인해줘".
 * A routine needs days, a time and either "마다" or an every-day word (매일·평일·주말).
 */

const WEEK = '일월화수목금토' // index = Date.getDay()
const EVERY: Record<string, number[]> = {
  매일: [0, 1, 2, 3, 4, 5, 6],
  날마다: [0, 1, 2, 3, 4, 5, 6],
  평일: [1, 2, 3, 4, 5],
  주말: [0, 6]
}
const NAMED = '[월화수목금토일]요일'
const DAYS = new RegExp(
  `^(매일|날마다|평일|주말|${NAMED}(?:\\s*(?:이랑|하고|과|와|,)?\\s*${NAMED})*|[월화수목금토일]{2,7}(?=\\s|마다))\\s*(마다)?\\s*(?:에|에는)?\\s*`
)

const pad = (n: number): string => String(n).padStart(2, '0')

function daysOf(word: string): number[] {
  if (EVERY[word]) return EVERY[word]
  const chars = word.includes('요일') ? [...word.matchAll(/([월화수목금토일])요일/g)].map((m) => m[1]) : [...word]
  return [...new Set(chars.map((c) => WEEK.indexOf(c)))].sort((a, b) => a - b)
}

export function parseRoutine(text: string): { days: number[]; time: string; body: string } | null {
  const t = text.trim().replace(/[.?!~]+$/, '').trim().replace(/\s+/g, ' ')
  const d = t.match(DAYS)
  if (!d) return null
  const word = d[1]
  const tm = readTime(t.slice(d[0].length))
  if (!tm.time || tm.bad) return null
  const after = tm.rest.trim()
  const every = word in EVERY
  const madda = d[2] !== undefined || /^마다/.test(after)
  if (!every && !madda) return null
  const body = after.replace(/^(마다|에는|에)\s*/, '').replace(/^,\s*/, '').trim()
  if (body === '') return null
  return { days: daysOf(word), time: `${pad(tm.time.h)}:${pad(tm.time.m)}`, body }
}

/** "평일 08:00", "월·수·금 07:00", "매일 09:00". */
export function routineLabel(days: number[], time: string): string {
  const key = days.join(',')
  const word = Object.entries(EVERY).find(([w, v]) => w !== '날마다' && v.join(',') === key)?.[0]
  const named = days.length === 1 ? `${WEEK[days[0]]}요일` : days.map((x) => WEEK[x]).join('·')
  return `${word ?? named} ${time}`
}
