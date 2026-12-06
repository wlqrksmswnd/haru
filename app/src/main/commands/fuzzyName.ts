// Whisper misspells names it does not know ("크롬" → "그럼"/"크롭", "디코" → "뒤코"). When the
// spoken name matches nothing, a known name whose jamo are close enough is tried instead, but
// only if it is the only one that close (voice accuracy design B3).

const HANGUL_START = 0xac00
const HANGUL_END = 0xd7a3

/** Hangul syllables split into initial/medial/final jamo; other characters lowercased; spaces dropped. */
function jamo(s: string): string[] {
  const out: string[] = []
  for (const ch of s.toLowerCase()) {
    if (/\s/.test(ch)) continue
    const c = ch.codePointAt(0) ?? 0
    if (c >= HANGUL_START && c <= HANGUL_END) {
      const i = c - HANGUL_START
      out.push(`L${Math.floor(i / 588)}`, `V${Math.floor((i % 588) / 28)}`)
      if (i % 28 !== 0) out.push(`T${i % 28}`)
    } else {
      out.push(ch)
    }
  }
  return out
}

function levenshtein(a: string[], b: string[]): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return d[b.length]
}

export function jamoDistance(a: string, b: string): number {
  return levenshtein(jamo(a), jamo(b))
}

// Revised Romanization of Korean; finals use their representative sound (ㄱ류 k, ㄷ류 t, ㅂ류 p …).
const INITIALS = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h']
const MEDIALS = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i']
const FINALS = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'k', 'm', 'l', 'l', 'l', 'p', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't']

/** Hangul syllables → romanized letters; other characters lowercased; spaces, `_` and `-` dropped. */
export function romanize(s: string): string {
  let out = ''
  for (const ch of s.toLowerCase()) {
    if (/[\s_-]/.test(ch)) continue
    const c = ch.codePointAt(0) ?? 0
    if (c >= HANGUL_START && c <= HANGUL_END) {
      const i = c - HANGUL_START
      out += INITIALS[Math.floor(i / 588)] + MEDIALS[Math.floor((i % 588) / 28)] + FINALS[i % 28]
    } else {
      out += ch
    }
  }
  return out
}

const key = (s: string): string => s.toLowerCase().replace(/\s+/g, '')
const hasHangul = (s: string): boolean => /[가-힣]/.test(s)
const hasLatin = (s: string): boolean => /[a-z]/i.test(s)

/**
 * The one known name close to `spoken`, or null: spoken has 2+ characters, no name matches it
 * exactly, and exactly one name is close. A Hangul spoken name and a Latin known name ("하루" /
 * "Haru") are compared romanized, within max(1, floor(0.3 × romanized name length)); otherwise
 * jamo are compared, within max(1, floor(0.4 × the name's jamo count)).
 */
export function guessName(spoken: string, names: string[]): string | null {
  if (key(spoken).length < 2) return null
  const close = new Map<string, string>()
  const spokenHangul = hasHangul(spoken)
  const spokenRoman = romanize(spoken)
  for (const name of names) {
    const k = key(name)
    if (!k) continue
    if (k === key(spoken)) return null
    let near: boolean
    if (spokenHangul && hasLatin(name)) {
      const r = romanize(name)
      near = levenshtein([...spokenRoman], [...r]) <= Math.max(1, Math.floor(r.length * 0.3))
    } else {
      const d = jamoDistance(spoken, name)
      if (d === 0) return null
      near = d <= Math.max(1, Math.floor(jamo(name).length * 0.4))
    }
    if (near && !close.has(k)) close.set(k, name)
  }
  return close.size === 1 ? [...close.values()][0] : null
}
