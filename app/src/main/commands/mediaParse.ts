import { parseKoreanNumber } from './koreanNumber'
import type { MediaOp, VolumeOp } from './types'

/**
 * Volume and media keys (stage 3.5-2): "볼륨 좀 올려줘", "볼륨 30으로", "소리 꺼줘", "음소거 풀어줘",
 * "다음 곡", "노래 멈춰", "일시정지". A media sentence has no subject or a media word
 * (노래·음악·곡·영상): "스포티파이 틀어줘" and "아이유 좋은 날 틀어줘" are not media keys.
 */
const TAIL = '(?:\\s*(?:줘|주세요|줄래|봐|요))*$'
const VOLUME = /^(?:볼륨|소리|음량)\s*(?:좀|을|를|이|가)?\s*(.*)$/
const LEVEL = new RegExp(
  `^(\\S+?)\\s*(?:퍼센트|%|프로)?\\s*(?:으로|로)?\\s*(?:해|맞춰|놔|바꿔|줄여|올려|낮춰|높여)?${TAIL}`
)
const MUTE = new RegExp(`^음소거\\s*(?:해|시켜)?${TAIL}`)
const UNMUTE = new RegExp(`^음소거\\s*(?:풀어|해제|해제해|꺼|끄고|없애)${TAIL}`)

export function parseVolume(t: string): { op: VolumeOp; level?: number } | null {
  if (UNMUTE.test(t)) return { op: 'unmute' }
  if (MUTE.test(t)) return { op: 'mute' }
  const rest = t.match(VOLUME)?.[1]?.trim()
  if (rest === undefined || rest === '') return null
  const words = rest.replace(/^(?:좀|더|조금|많이|살짝)\s*/, '')
  if (/^(?:올려|키워|높여|크게|업)/.test(words)) return { op: 'up' }
  if (/^(?:줄여|내려|낮춰|작게|다운)/.test(words)) return { op: 'down' }
  if (/^(?:꺼|끄|음소거|없애|죽여)/.test(words)) return { op: 'mute' }
  if (/^(?:켜|살려|다시\s*켜)/.test(words)) return { op: 'unmute' }
  const n = rest.match(LEVEL)?.[1]
  if (n === undefined) return null
  const level = parseKoreanNumber(n.replace(/(?:퍼센트|%|프로)$/, ''))
  if (level === null || !Number.isInteger(level) || level < 0 || level > 100) return null
  return { op: 'set', level }
}

const MEDIA_SUBJECT = '(?:(?:노래|음악|곡|영상|동영상)(?:\\s*(?:좀|을|를|이|가))?\\s*)?'
const SKIP = new RegExp(
  `^(?:(?:노래|음악|곡)\\s*)?(다음|담|이전|앞|전)\\s*(?:곡|노래|트랙|영상|동영상)(?:\\s*(?:으로|로))?\\s*(?:틀어|넘겨|재생해|재생|가)?${TAIL}`
)
const NEXT_WORD = new RegExp(`^(?:노래|음악|곡|영상)\\s*(?:좀\\s*)?넘겨${TAIL}`)
const PLAY_PAUSE = new RegExp(
  `^${MEDIA_SUBJECT}(?:다시\\s*)?(?:멈춰|멈춰봐|정지(?:해)?|일시\\s*정지(?:해)?|재생(?:해)?|틀어|계속\\s*(?:틀어|재생해|재생)?)${TAIL}`
)

export function parseMedia(t: string): MediaOp | null {
  const skip = t.match(SKIP)?.[1]
  if (skip) return skip === '다음' || skip === '담' ? 'next' : 'previous'
  if (NEXT_WORD.test(t)) return 'next'
  if (PLAY_PAUSE.test(t)) return 'playPause'
  return null
}
