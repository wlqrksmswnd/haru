import { cleanForTyping } from '../tools/typing'
import type { AskText } from './oneShot'

/**
 * Two small AI calls that end in text typed into a window (stage 3.5-7). Both come out of
 * `cleanForTyping`, so the answer is one line. The spoken words are the user's own message:
 * they go to the AI for this one call only and are never kept.
 */

const POLISH_SYSTEM = [
  '다음은 사용자가 말한 것을 받아쓴 글이에요. 입력창에 그대로 넣을 글로 다듬어 주세요.',
  '"음", "어", "그러니까" 같은 군말과 말을 더듬은 곳을 지우고, 띄어쓰기와 문장부호만 바로잡아요.',
  '말을 바꾸거나 더하지 마세요. 뜻이 달라지는 고침은 하지 마세요.',
  '설명이나 따옴표 없이 다듬은 글만 쓰세요.'
].join('\n')

const DIRECT_SYSTEM = [
  '사용자가 상대에게 보내려는 말을 전해 주세요. 사용자가 말한 내용을 바로 보낼 한 문장의 글로 써 주세요.',
  '말투는 사용자가 쓴 말투(존댓말이면 존댓말, 반말이면 반말)를 따르고, 없던 내용을 더하지 마세요.',
  '설명이나 따옴표 없이 보낼 글만 쓰세요.'
].join('\n')

/** An answer this much shorter than the words is a cut, not a polish: the words stay. */
const MIN_RATIO = 0.5
/** A polish this much longer added something (an explanation, more sentences): the words stay. */
const MAX_RATIO = 1.5
/** Indirect -> direct speech may grow a short message: up to twice, or 10 characters more. */
const DIRECT_MAX_RATIO = 2
const DIRECT_MAX_EXTRA = 10
const MAX_TOKENS = 1024

/** 군말을 지우고 문장부호를 고친 글. AI가 없거나 이상하게 답하면 받아쓴 그대로(한 줄로). */
export async function polishDictation(ask: AskText | null, raw: string): Promise<string> {
  const plain = cleanForTyping(raw)
  if (!ask || plain === '') return plain
  const polished = cleanForTyping((await ask(POLISH_SYSTEM, raw, MAX_TOKENS)) ?? '')
  const n = [...plain].length
  const m = [...polished].length
  if (polished === '' || m < n * MIN_RATIO || m > n * MAX_RATIO) return plain
  return polished
}

/** "…라고 보내줘"의 …: 사용자가 한 말을 보낼 글로. AI가 없으면 말한 그대로. */
export async function directSpeech(ask: AskText | null, message: string): Promise<string> {
  const plain = cleanForTyping(message)
  if (!ask || plain === '') return plain
  const out = cleanForTyping((await ask(DIRECT_SYSTEM, message, MAX_TOKENS)) ?? '')
  const n = [...plain].length
  const m = [...out].length
  if (out === '' || m < n * MIN_RATIO || m > Math.max(n * DIRECT_MAX_RATIO, n + DIRECT_MAX_EXTRA)) return plain
  return out
}

const PICK_SYSTEM = [
  '사용자가 앱의 버튼을 눌러 달라고 말했어요. 아래 번호 붙은 버튼 이름 중 말한 버튼과 같은 것의 번호 하나만 답하세요.',
  '이름은 영어일 수도 있어요(셔플은 shuffle, 반복은 repeat). 맞는 것이 없으면 0이라고만 답하세요.',
  '번호 외의 말은 쓰지 마세요.'
].join('\n')
/** Only this many names go to the AI, cut to this many characters each. */
const PICK_MAX_NAMES = 80
const PICK_NAME_CHARS = 40

/**
 * The 0-based index of the button the words mean, or null: the AI sees the spoken words and the
 * names only (at most 80, 40 characters each), nothing else of the screen.
 */
export async function pickControl(ask: AskText | null, spoken: string, names: string[]): Promise<number | null> {
  const shown = names.slice(0, PICK_MAX_NAMES).map((n) => [...n.replace(/\s+/g, ' ').trim()].slice(0, PICK_NAME_CHARS).join(''))
  if (!ask || shown.length === 0) return null
  const user = `말: ${spoken}\n${shown.map((n, i) => `${i + 1}. ${n}`).join('\n')}`
  const answer = await ask(PICK_SYSTEM, user, 16)
  const n = Number(answer?.match(/\d+/)?.[0])
  return Number.isInteger(n) && n >= 1 && n <= shown.length ? n - 1 : null
}
