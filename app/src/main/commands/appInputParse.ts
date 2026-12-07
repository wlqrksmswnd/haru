/**
 * Sentences that type text into the window in front (stage 3.5-7): "답장 좋아 7시에 봐",
 * "좋아라고 써줘", "여기에 고마워 써줘". A sentence with nothing to type ("편지 써줘") says null.
 */

/** "답장" must stand alone: "답장해줘", "답장이 왔어", "답장을 써줘" talk about a reply, they hold none. */
const REPLY = /^답장(?:\s*[:：]\s*|\s+)(.+)$/
/** "답장 보내줘", "답장 좀 써줘", "답장 확인해줘": a request about the reply, not its text */
const REQUEST_ONLY = /^(?:좀\s*)?(?:보내|써|해|확인해|적어|입력해|쳐|보내봐|해봐)(?:\s*(?:줘|주세요|줄래|줄래요))?$/
/** "○○라고 써줘/적어줘/입력해줘", "여기에 ○○ 써줘" */
const WRITE_VERB = '(?:써|적어|입력해|쳐)(?:\\s*(?:줘|주세요|줄래|줄래요|봐))?'
const QUOTED_WRITE = new RegExp(`^(?:여기에?\\s*)?(.+?)\\s*라고\\s*${WRITE_VERB}$`)
const HERE_WRITE = new RegExp(`^여기에?\\s+(.+?)\\s+${WRITE_VERB}$`)
/** "답장 왔어?", "답장 있어" ask about a reply: nothing to type */
const REPLY_QUESTION = /^(?:왔|와\s|안\s*왔|있|없|언제|뭐)/
const QUOTES = /^['"‘“「『]+|['"’”」』]+$/g

function hasFinalConsonant(ch: string): boolean {
  const c = ch.charCodeAt(0)
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0
}

/** "책이라고" → 책, "사이라고" → 사이: the 이 before 라고 only follows a letter with a final consonant. */
function dropCopula(body: string): string {
  return body.length >= 2 && body.endsWith('이') && hasFinalConsonant(body[body.length - 2]) ? body.slice(0, -1) : body
}

/** "받아써줘", "받아쓰기", "받아 적어줘", "받아쓰기 해줘": one long listen whose words are typed in. */
const DICTATE = /^받아\s*(?:쓰기|써|쓰|적어|적기)(?:\s*(?:해|좀))*(?:\s*(?:줘|주세요|줄래|줄래요|봐))?$/

export function parseDictate(t: string): boolean {
  return DICTATE.test(t.trim().replace(/[.!?~]+$/, '').trim())
}

export function parseTypeText(t: string): string | null {
  const s = t.trim()
  let body: string | undefined
  const reply = s.match(REPLY)
  if (reply) {
    if (/[?？]$/.test(reply[1]) || REPLY_QUESTION.test(reply[1]) || REQUEST_ONLY.test(reply[1].trim())) return null
    body = reply[1]
  } else {
    const quoted = s.match(QUOTED_WRITE)
    if (quoted) body = dropCopula(quoted[1].trim())
    else body = s.match(HERE_WRITE)?.[1]
  }
  const text = body?.replace(QUOTES, '').trim()
  return text ? text : null
}

export type PressParse = { app: string | null; control: string; action: 'press' | 'on' | 'off' }

/** The verb that ends the sentence: 켜 → on, 꺼 → off, 눌러·클릭 → press. */
const PRESS_VERB = /^(.+?)\s*(켜|꺼|눌러|누르|클릭해?)(?:\s*(?:줘|주세요|줄래|줄래요|봐|봐줘))?$/
const CONTROL_KIND = /\s*(?:버튼|토글|스위치|체크\s*박스)$/

/**
 * "스포티파이에서 셔플 켜줘", "저장 버튼 눌러줘", "반복 꺼줘": a control named in an app. It needs
 * "○○에서" or the word 버튼/눌러/클릭, or "크롬 켜줘" would be a control called 크롬.
 */
export function parsePress(t: string): PressParse | null {
  const s = t.trim().replace(/[.!?~]+$/, '').trim()
  const m = s.match(PRESS_VERB)
  if (!m) return null
  const action = m[2] === '켜' ? 'on' : m[2] === '꺼' ? 'off' : 'press'
  let rest = m[1].trim()
  let app: string | null = null
  const inApp = rest.match(/^(.+?)에서\s+(.+)$/)
  if (inApp) {
    app = inApp[1].trim()
    rest = inApp[2].trim()
  }
  const kind = CONTROL_KIND.test(rest)
  if (!app && !kind && action !== 'press') return null
  let control = rest.replace(CONTROL_KIND, '').trim()
  if (control.length > 2) control = control.replace(/[을를]$/, '').trim()
  if (!control || control.length > 40) return null
  return { app, control, action }
}
