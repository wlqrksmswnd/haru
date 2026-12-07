/**
 * Questions about what is on the screen (stage 3.5-6): "이거 뭐야", "이 코드 뭐가 문제야" (what),
 * "나이트 라이트 어디서 켜", "저장 버튼 어디 있어" (where: a place on the screen to point at).
 * Only these take a screenshot, so the rules stay narrow: a pointing word up front for "what",
 * a settings-like word or "어디서 + verb" for "where". "도쿄 메모 어디 있어" is no screen question.
 */

const THINGS = '(?:코드|에러|오류|메시지|창|화면|글|문장|버튼|그래프|표|아이콘|사진|그림)'
/** The sentence points at something: "이거", "저건", "여기", "이 에러", "화면에". */
const POINTING = new RegExp(`^(?:이거|이게|이건|이것|저거|저게|저건|저것|여기|거기|화면에|[이저]\\s*${THINGS})`)
const ASKING = /(뭐|무슨|뭔|왜|어떻게|설명)/
/** Ends as a command, not a question ("이 창 최대화해줘", "이거 맡아줘"). */
const COMMAND = /(최대화|최소화|닫|꺼\s*줘|켜\s*줘|알려|맡아|옮겨|게임)/

const WHERE = [
  // no 해·하: "회의 어디서 해" asks for a place in the world, not on the screen
  /\S\s*어디서\s*(?:켜|꺼|바꿔|바꾸|설정|찾|열|눌러)/,
  /(?:버튼|메뉴|설정|옵션|모드|탭|스위치|아이콘)\s*(?:은|는|이|가)?\s*어디\s*(?:있|야|에)/,
  /어디\s*(?:를\s*)?눌러/,
  /^여기서\s*(?:뭐|뭘|어디)\s*(?:를\s*)?눌러/
]

function clean(text: string): string {
  return text.trim().replace(/[.?!]+$/, '').trim().replace(/\s+/g, ' ')
}

export function parseScreenQuestion(text: string): { where: boolean } | null {
  const t = clean(text)
  if (!t) return null
  if (WHERE.some((r) => r.test(t))) return { where: true }
  if (POINTING.test(t) && ASKING.test(t) && !COMMAND.test(t)) return { where: false }
  return null
}

/**
 * A short sentence after a screen answer goes on about the screen only with a word that leans on
 * it ("그럼 이건?", "더 자세히", "왜?", "그거 끄려면?"); "오늘 날씨 어때" or "유튜브 틀어줘" is new.
 */
export function isScreenFollowUp(text: string): boolean {
  return /(그럼|그러면|그래서|이건|이거|이게|저건|저거|저게|그건|그거|그게|여기|거기|저기|어디|자세히|더\s|^더|다른|다음|^왜|뭐\s*눌러)/.test(
    text.trim()
  )
}

/** For a follow-up ("그럼 이건 어디서 꺼"): only whether it asks for a place. */
export function isWhereQuestion(text: string): boolean {
  return /어디|(?:뭐|뭘)\s*(?:를\s*)?눌러/.test(text)
}
