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
