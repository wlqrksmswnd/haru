import { parseKoreanNumber } from './koreanNumber'

/**
 * Spoken arithmetic (stage 3.5-2): "16 곱하기 5는?", "삼백 더하기 이십 빼기 오", "1,200의 15퍼센트".
 * Numbers and operators only, read word by word: a word that is neither makes it no sum (null),
 * so "3시에 회의 잡아줘" and "2번" stay with the other rules. No eval.
 */
export type Calc = { expr: string; value: number } | { expr: string; error: 'divZero' }

type Op = '+' | '−' | '×' | '÷'
type Num = { value: number; shown: string }

const OPS: [RegExp, Op][] = [
  [/^(?:더하기|플러스|\+)$/, '+'],
  [/^(?:빼기|마이너스|-|−)$/, '−'],
  [/^(?:곱하기|곱|x|×|\*)$/i, '×'],
  [/^(?:나누기|÷|\/)$/, '÷']
]

/** What may close the sentence: "는?", "얼마야", "계산해줘", "=". */
const END = /\s*(?:은|는)?\s*(?:얼마야|얼마예요|얼마지|얼마|뭐야|이야|야|계산해\s*줘|계산해|계산|=)?\s*[?？=.!]*\s*$/
const PERCENT = /(\S+?)\s*의\s*(\S+?)\s*(?:퍼센트|%|프로)/g

function readNumber(word: string): Num | null {
  const pct = word.match(/^(.+?)(?:퍼센트|%|프로)$/)
  if (pct) {
    const n = readNumber(pct[1])
    return n ? { value: n.value / 100, shown: `${n.shown}%` } : null
  }
  const plain = word.replace(/(\d),(?=\d{3})/g, '$1')
  if (/^\d+(?:\.\d+)?$/.test(plain)) return { value: Number(plain), shown: plain }
  // Hangul numbers only ("삼백", "이십"); "2번" and "3시에" are no numbers
  if (!/^[영공일이삼사오육칠팔구십백천만억]+$/.test(word)) return null
  const n = parseKoreanNumber(word)
  return n === null ? null : { value: n, shown: String(n) }
}

const round = (v: number): number => Number(v.toPrecision(10))

export function parseCalc(text: string): Calc | null {
  let t = text.trim()
  // strip what closes the sentence, more than once ("5는 얼마야?")
  for (let i = 0; i < 3; i++) t = t.replace(END, '').trim()
  // "1200의 15퍼센트" → "1200 × 15퍼센트"
  t = t.replace(PERCENT, '$1 × $2%')
  // spaces around symbols: "12*3", "7/0"
  t = t.replace(/([+*/×÷−=]|(?<=\d)-(?=\d))/g, ' $1 ').replace(/\s+/g, ' ').trim()
  t = t.replace(/(\d)(는|은)$/, '$1') // "5는" when END left it
  if (t === '') return null
  const words = t.split(' ')
  const nums: Num[] = []
  const ops: Op[] = []
  for (const [i, w] of words.entries()) {
    if (i % 2 === 0) {
      const n = readNumber(w)
      if (!n) return null
      nums.push(n)
    } else {
      const op = OPS.find(([re]) => re.test(w))?.[1]
      if (!op) return null
      ops.push(op)
    }
  }
  if (ops.length === 0 || nums.length !== ops.length + 1) return null
  const expr = nums.map((n, i) => (i === 0 ? n.shown : `${ops[i - 1]} ${n.shown}`)).join(' ')
  // × and ÷ first, then + and − from left to right
  const terms: number[] = [nums[0].value]
  const signs: Op[] = []
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    const n = nums[i + 1].value
    if (op === '×') terms[terms.length - 1] *= n
    else if (op === '÷') {
      if (n === 0) return { expr, error: 'divZero' }
      terms[terms.length - 1] /= n
    } else {
      signs.push(op)
      terms.push(n)
    }
  }
  let value = terms[0]
  signs.forEach((s, i) => (value = s === '+' ? value + terms[i + 1] : value - terms[i + 1]))
  return { expr, value: round(value) }
}
