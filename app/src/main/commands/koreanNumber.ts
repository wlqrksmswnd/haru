const DIGITS: Record<string, number> = {
  영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9
}
const SMALL_UNITS: Record<string, number> = { 십: 10, 백: 100, 천: 1000 }

/** Arabic digits ("3000") or Sino-Korean numerals ("삼천", "오천백칠십삼"). Returns null if not a number. */
export function parseKoreanNumber(s: string): number | null {
  const t = s.trim()
  if (/^\d+$/.test(t)) return Number(t)
  if (t === '') return null

  let total = 0 // completed 만 groups
  let section = 0 // value below 만
  let current = 0 // pending digit
  for (const ch of t) {
    if (ch in DIGITS) {
      current = DIGITS[ch]
    } else if (ch in SMALL_UNITS) {
      section += (current || 1) * SMALL_UNITS[ch]
      current = 0
    } else if (ch === '만') {
      total += (section + current || 1) * 10000
      section = 0
      current = 0
    } else {
      return null
    }
  }
  return total + section + current
}
